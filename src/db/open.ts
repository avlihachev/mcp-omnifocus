import { existsSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { formatLocalIso } from "../dates.js";
import { findMissingColumns } from "./schema.js";

export class DatabaseUnavailableError extends Error {}

export class DatabaseNotFoundError extends DatabaseUnavailableError {
  constructor(dbPath: string) {
    super(`OmniFocus database not found at ${dbPath}. Set OMNIFOCUS_DB_PATH if it lives elsewhere.`);
    this.name = "DatabaseNotFoundError";
  }
}

export class DatabaseNotReadableError extends DatabaseUnavailableError {
  constructor(dbPath: string, code: string | undefined) {
    super(
      `OmniFocus database at ${dbPath} cannot be read (${code ?? "unknown error"}). ` +
        "macOS may be keeping the app that runs this server away from other apps' data; " +
        "check its permissions under System Settings > Privacy & Security.",
    );
    this.name = "DatabaseNotReadableError";
  }
}

export class IncompleteWalError extends DatabaseUnavailableError {
  constructor(dbPath: string) {
    super(
      `OmniFocus database at ${dbPath} has a write-ahead log without its -shm index file. ` +
        "Reading it would create that file in OmniFocus's folder, which this server never does. " +
        "Open OmniFocus once and try again.",
    );
    this.name = "IncompleteWalError";
  }
}

export class SchemaMismatchError extends DatabaseUnavailableError {
  readonly missing: string[];

  constructor(missing: string[]) {
    super(
      `OmniFocus database schema is not supported (missing: ${missing.join(", ")}). ` +
        "The installed OmniFocus version may not be supported by this server.",
    );
    this.name = "SchemaMismatchError";
    this.missing = missing;
  }
}

const checkedPaths = new Set<string>();

function open(dbPath: string, immutable: boolean): DatabaseSync {
  if (!immutable) return new DatabaseSync(dbPath, { readOnly: true });
  const url = pathToFileURL(dbPath);
  url.searchParams.set("immutable", "1");
  return new DatabaseSync(url, { readOnly: true });
}

function read<T>(dbPath: string, immutable: boolean, fn: (db: DatabaseSync) => T): T {
  const db = open(dbPath, immutable);
  try {
    if (!checkedPaths.has(dbPath)) {
      const missing = findMissingColumns(db);
      if (missing.length > 0) throw new SchemaMismatchError(missing);
      checkedPaths.add(dbPath);
    }
    return fn(db);
  } finally {
    db.close();
  }
}

function isSqliteError(error: unknown): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === "ERR_SQLITE_ERROR";
}

function assertReadable(dbPath: string): void {
  try {
    statSync(dbPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") throw new DatabaseNotFoundError(dbPath);
    throw new DatabaseNotReadableError(dbPath, code);
  }
}

// a plain read-only open creates whichever of -wal and -shm is missing, so it is used only when both exist
function mustReadImmutable(dbPath: string): boolean {
  const walPath = `${dbPath}-wal`;
  if (!existsSync(walPath)) return true;
  if (existsSync(`${dbPath}-shm`)) return false;
  if (statSync(walPath).size === 0) return true;
  throw new IncompleteWalError(dbPath);
}

export function withDatabase<T>(dbPath: string, fn: (db: DatabaseSync) => T): T {
  assertReadable(dbPath);
  if (!mustReadImmutable(dbPath)) return read(dbPath, false, fn);
  try {
    return read(dbPath, true, fn);
  } catch (error) {
    if (isSqliteError(error) && !mustReadImmutable(dbPath)) return read(dbPath, false, fn);
    throw error;
  }
}

export function dataAsOf(dbPath: string): string {
  const walPath = `${dbPath}-wal`;
  const mtimes = [statSync(dbPath).mtimeMs];
  if (existsSync(walPath)) mtimes.push(statSync(walPath).mtimeMs);
  return formatLocalIso(new Date(Math.max(...mtimes)));
}
