import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fileURLToPath } from "node:url";

const SCHEMA = readFileSync(fileURLToPath(new URL("../fixtures/schema.sql", import.meta.url)), "utf8");
const CORE_DATA_EPOCH_OFFSET = 978307200;
const DEFAULT_ADDED = "2026-01-01T00:00:00Z";

export interface Fixture {
  path: string;
  db: DatabaseSync;
  close(): void;
}

export function createFixture(opts: { dirName?: string; wal?: boolean } = {}): Fixture {
  const root = mkdtempSync(join(tmpdir(), "mcp-omnifocus-"));
  const dir = opts.dirName ? join(root, opts.dirName) : root;
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "OmniFocusDatabase.db");
  const db = new DatabaseSync(path);
  db.exec("pragma journal_mode = wal");
  db.exec(SCHEMA);
  const keeper = opts.wal ? new DatabaseSync(path) : undefined;
  keeper?.prepare("select count(*) from Task").get();
  return {
    path,
    db,
    close() {
      for (const connection of [db, keeper]) {
        try {
          connection?.close();
        } catch {
          // already closed by the test
        }
      }
      rmSync(root, { recursive: true, force: true });
    },
  };
}

export function cd(iso: string): number {
  return Date.parse(iso) / 1000 - CORE_DATA_EPOCH_OFFSET;
}

function localFloatingText(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.000`
  );
}

function optionalCd(iso: string | undefined): number | null {
  return iso === undefined ? null : cd(iso);
}

function insert(db: DatabaseSync, table: string, values: Record<string, SQLInputValue>): void {
  const columns = db.prepare(`pragma table_info(${table})`).all() as unknown as {
    name: string;
    type: string;
    notnull: number;
  }[];
  const row: Record<string, SQLInputValue> = {};
  for (const column of columns) {
    const given = values[column.name];
    if (given !== undefined && given !== null) {
      row[column.name] = given;
    } else if (column.notnull) {
      const type = column.type.toLowerCase();
      row[column.name] = type === "text" || type === "varchar" ? "" : type === "blob" ? new Uint8Array() : 0;
    }
  }
  const names = Object.keys(row);
  db.prepare(`insert into ${table} (${names.join(", ")}) values (${names.map(() => "?").join(", ")})`).run(
    ...names.map((name) => row[name]),
  );
}

export function addFolder(db: DatabaseSync, f: { id: string; name: string; parent?: string }): void {
  insert(db, "Folder", {
    persistentIdentifier: f.id,
    name: f.name,
    parent: f.parent ?? null,
    dateAdded: cd(DEFAULT_ADDED),
    dateModified: cd(DEFAULT_ADDED),
  });
}

export function addProject(
  db: DatabaseSync,
  p: {
    id: string;
    name: string;
    status?: string;
    folder?: string;
    remaining?: number;
    available?: number;
    due?: string;
    flagged?: boolean;
  },
): void {
  const status = p.status ?? "active";
  insert(db, "Task", {
    persistentIdentifier: p.id,
    name: p.name,
    projectInfo: `pi-${p.id}`,
    containingProjectInfo: `pi-${p.id}`,
    flagged: p.flagged ? 1 : 0,
    effectiveFlagged: p.flagged ? 1 : 0,
    dateDue: p.due ? localFloatingText(p.due) : null,
    effectiveDateDue: optionalCd(p.due),
    dateAdded: cd(DEFAULT_ADDED),
    dateModified: cd(DEFAULT_ADDED),
  });
  insert(db, "ProjectInfo", {
    pk: `pi-${p.id}`,
    task: p.id,
    status,
    effectiveStatus: status,
    folder: p.folder ?? null,
    numberOfRemainingTasks: p.remaining ?? 0,
    numberOfAvailableTasks: p.available ?? 0,
  });
}

export function addTask(
  db: DatabaseSync,
  t: {
    id: string;
    name: string;
    project?: string;
    parent?: string;
    inbox?: boolean;
    flagged?: boolean;
    due?: string;
    defer?: string;
    planned?: string;
    completed?: string;
    dropped?: string;
    containerCompleted?: string;
    containerDropped?: string;
    blocked?: boolean;
    deferredBlocked?: boolean;
    note?: string;
    estimatedMinutes?: number;
    repeatRule?: string;
    repeatMethod?: string;
    added?: string;
    dueText?: string;
  },
): void {
  const added = cd(t.added ?? DEFAULT_ADDED);
  insert(db, "Task", {
    persistentIdentifier: t.id,
    name: t.name,
    containingProjectInfo: t.project ? `pi-${t.project}` : null,
    parent: t.parent ?? t.project ?? null,
    inInbox: t.inbox ? 1 : 0,
    effectiveInInbox: t.inbox ? 1 : 0,
    flagged: t.flagged ? 1 : 0,
    effectiveFlagged: t.flagged ? 1 : 0,
    dateDue: t.dueText ?? (t.due ? localFloatingText(t.due) : null),
    effectiveDateDue: optionalCd(t.due),
    dateToStart: t.defer ? localFloatingText(t.defer) : null,
    effectiveDateToStart: optionalCd(t.defer),
    datePlanned: t.planned ? localFloatingText(t.planned) : null,
    effectiveDatePlanned: optionalCd(t.planned),
    dateCompleted: optionalCd(t.completed),
    effectiveDateCompleted: optionalCd(t.completed ?? t.containerCompleted),
    dateHidden: optionalCd(t.dropped),
    effectiveDateHidden: optionalCd(t.dropped ?? t.containerDropped),
    blocked: t.blocked ? 1 : 0,
    blockedByFutureStartDate: t.deferredBlocked ? 1 : 0,
    plainTextNote: t.note ?? null,
    estimatedMinutes: t.estimatedMinutes ?? null,
    repetitionRuleString: t.repeatRule ?? null,
    repetitionScheduleTypeString: t.repeatMethod ?? null,
    dateAdded: added,
    dateModified: added,
  });
}

export function addTag(
  db: DatabaseSync,
  t: { id: string; name: string; parent?: string; hidden?: boolean; remaining?: number; available?: number },
): void {
  const hidden = t.hidden ? cd(DEFAULT_ADDED) : null;
  insert(db, "Context", {
    persistentIdentifier: t.id,
    name: t.name,
    parent: t.parent ?? null,
    dateHidden: hidden,
    effectiveDateHidden: hidden,
    remainingTaskCount: t.remaining ?? 0,
    availableTaskCount: t.available ?? 0,
    dateAdded: cd(DEFAULT_ADDED),
    dateModified: cd(DEFAULT_ADDED),
  });
}

export function tagTask(db: DatabaseSync, taskId: string, tagId: string): void {
  const { n } = db.prepare("select count(*) n from TaskToTag where task = ?").get(taskId) as { n: number };
  insert(db, "TaskToTag", {
    persistentIdentifier: `${taskId}.${tagId}`,
    task: taskId,
    tag: tagId,
    rankInTask: new Uint8Array([0, n + 1]),
    dateAdded: cd(DEFAULT_ADDED),
    dateModified: cd(DEFAULT_ADDED),
  });
}
