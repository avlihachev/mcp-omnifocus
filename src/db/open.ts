import { existsSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { formatLocalIso } from "../dates.js";
import { findMissingColumns } from "./schema.js";

export class DatabaseNotFoundError extends Error {
  constructor(dbPath: string) {
    super(`OmniFocus database not found at ${dbPath}. Set OMNIFOCUS_DB_PATH if it lives elsewhere.`);
    this.name = "DatabaseNotFoundError";
  }
}

export class SchemaMismatchError extends Error {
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

export function withDatabase<T>(dbPath: string, fn: (db: DatabaseSync) => T): T {
  if (!existsSync(dbPath)) throw new DatabaseNotFoundError(dbPath);
  const walPath = `${dbPath}-wal`;
  // a plain read-only open of a WAL database without its -wal creates -wal and -shm next to it
  if (existsSync(walPath)) return read(dbPath, false, fn);
  try {
    return read(dbPath, true, fn);
  } catch (error) {
    if (isSqliteError(error) && existsSync(walPath)) return read(dbPath, false, fn);
    throw error;
  }
}

export function dataAsOf(dbPath: string): string {
  const walPath = `${dbPath}-wal`;
  const mtimes = [statSync(dbPath).mtimeMs];
  if (existsSync(walPath)) mtimes.push(statSync(walPath).mtimeMs);
  return formatLocalIso(new Date(Math.max(...mtimes)));
}
