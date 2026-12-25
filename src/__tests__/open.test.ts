import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  DatabaseNotFoundError,
  DatabaseNotReadableError,
  DatabaseUnavailableError,
  IncompleteWalError,
  SchemaMismatchError,
  dataAsOf,
  withDatabase,
} from "../db/open.js";
import { findMissingColumns } from "../db/schema.js";
import { addTask, createFixture, type Fixture } from "./helpers/fixture.js";

let fx: Fixture | undefined;
afterEach(() => {
  fx?.close();
  fx = undefined;
});

const countTasks = (db: DatabaseSync) => ({ ...db.prepare("select count(*) c from Task").get() });

describe("withDatabase", () => {
  it("reads without creating sidecar files when no -wal exists", () => {
    fx = createFixture({ dirName: "Group Containers #1" });
    addTask(fx.db, { id: "t1", name: "A", inbox: true });
    fx.db.close();
    const before = readdirSync(dirname(fx.path)).sort();
    expect(before).toEqual(["OmniFocusDatabase.db"]);
    expect(withDatabase(fx.path, countTasks)).toEqual({ c: 1 });
    expect(readdirSync(dirname(fx.path)).sort()).toEqual(before);
  });

  it("reads rows that are still only in an existing -wal", () => {
    fx = createFixture({ wal: true });
    addTask(fx.db, { id: "t1", name: "A", inbox: true });
    expect(existsSync(fx.path + "-wal")).toBe(true);
    expect(withDatabase(fx.path, countTasks)).toEqual({ c: 1 });
  });

  it("refuses writes when no -wal exists", () => {
    fx = createFixture();
    fx.db.close();
    expect(() => withDatabase(fx!.path, (db) => db.exec("delete from Task"))).toThrow(/readonly/i);
  });

  it("refuses writes through an existing -wal", () => {
    fx = createFixture({ wal: true });
    expect(() => withDatabase(fx!.path, (db) => db.exec("delete from Task"))).toThrow(/readonly/i);
  });

  it("gets SQLite failures with the code the retry looks for", () => {
    fx = createFixture();
    fx.db.close();
    let code: unknown;
    try {
      withDatabase(fx.path, (db) => db.exec("delete from Task"));
    } catch (error) {
      code = (error as NodeJS.ErrnoException).code;
    }
    expect(code).toBe("ERR_SQLITE_ERROR");
  });

  it("reports a missing file with the path and the variable to set", () => {
    expect(() => withDatabase("/nonexistent/x.db", () => 1)).toThrow(DatabaseNotFoundError);
    expect(() => withDatabase("/nonexistent/x.db", () => 1)).toThrow(
      "OmniFocus database not found at /nonexistent/x.db. Set OMNIFOCUS_DB_PATH if it lives elsewhere.",
    );
  });

  it("tells a database it may not read from one that is not there", () => {
    fx = createFixture({ dirName: "locked" });
    fx.db.close();
    const dir = dirname(fx.path);
    chmodSync(dir, 0o000);
    try {
      const run = () => withDatabase(fx!.path, () => 1);
      expect(run).toThrow(DatabaseNotReadableError);
      expect(run).toThrow(/cannot be read/);
      expect(run).not.toThrow(DatabaseNotFoundError);
    } finally {
      chmodSync(dir, 0o700);
    }
  });

  it("gives every reason the database is unusable one common type", () => {
    expect(() => withDatabase("/nonexistent/x.db", () => 1)).toThrow(DatabaseUnavailableError);
  });

  it("reads past an empty -wal that has no -shm without creating one", () => {
    fx = createFixture();
    addTask(fx.db, { id: "t1", name: "A", inbox: true });
    fx.db.close();
    writeFileSync(fx.path + "-wal", "");
    const before = readdirSync(dirname(fx.path)).sort();
    expect(before).toEqual(["OmniFocusDatabase.db", "OmniFocusDatabase.db-wal"]);
    expect(withDatabase(fx.path, countTasks)).toEqual({ c: 1 });
    expect(readdirSync(dirname(fx.path)).sort()).toEqual(before);
  });

  it("refuses a -wal with content but no -shm instead of creating the -shm", () => {
    fx = createFixture({ wal: true });
    addTask(fx.db, { id: "t1", name: "A", inbox: true });
    const copyDir = join(dirname(fx.path), "copy");
    mkdirSync(copyDir);
    const copy = join(copyDir, "OmniFocusDatabase.db");
    copyFileSync(fx.path, copy);
    copyFileSync(fx.path + "-wal", copy + "-wal");
    const before = readdirSync(copyDir).sort();
    expect(before).toEqual(["OmniFocusDatabase.db", "OmniFocusDatabase.db-wal"]);
    const run = () => withDatabase(copy, countTasks);
    expect(run).toThrow(IncompleteWalError);
    expect(run).toThrow(/Open OmniFocus/);
    expect(readdirSync(copyDir).sort()).toEqual(before);
  });

  it("reports missing columns by name and does not run the callback", () => {
    fx = createFixture();
    fx.db.exec("alter table Task drop column effectiveDateDue");
    fx.db.close();
    let called = false;
    const run = () =>
      withDatabase(fx!.path, () => {
        called = true;
      });
    expect(run).toThrow(SchemaMismatchError);
    expect(run).toThrow(/missing: .*Task\.effectiveDateDue/);
    expect(run).toThrow(/may not be supported/);
    expect(called).toBe(false);
  });

  it("retries once through the -wal when OmniFocus starts during an immutable read", () => {
    fx = createFixture();
    addTask(fx.db, { id: "t1", name: "A", inbox: true });
    fx.db.close();
    let writer: DatabaseSync | undefined;
    let attempts = 0;
    const result = withDatabase(fx.path, (db) => {
      attempts += 1;
      if (attempts === 1) {
        writer = new DatabaseSync(fx!.path);
        writer.exec("update Task set name = 'B'");
        throw Object.assign(new Error("database disk image is malformed"), { code: "ERR_SQLITE_ERROR" });
      }
      return { ...db.prepare("select name from Task").get() };
    });
    writer?.close();
    expect(attempts).toBe(2);
    expect(result).toEqual({ name: "B" });
  });

  it("does not retry an error that is not from SQLite", () => {
    fx = createFixture();
    fx.db.close();
    let attempts = 0;
    expect(() =>
      withDatabase(fx!.path, () => {
        attempts += 1;
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(attempts).toBe(1);
  });
});

describe("findMissingColumns", () => {
  it("finds nothing missing in the real schema", () => {
    fx = createFixture();
    expect(findMissingColumns(fx.db)).toEqual([]);
  });

  it("names every missing column of a missing table", () => {
    fx = createFixture();
    fx.db.exec("drop table TaskToTag");
    expect(findMissingColumns(fx.db)).toEqual(["TaskToTag.task", "TaskToTag.tag", "TaskToTag.rankInTask"]);
  });
});

describe("dataAsOf", () => {
  it("follows the newer of the database and its -wal", () => {
    fx = createFixture({ wal: true });
    utimesSync(fx.path, new Date("2026-12-20T10:00:00+02:00"), new Date("2026-12-20T10:00:00+02:00"));
    utimesSync(fx.path + "-wal", new Date("2026-12-24T18:30:05+02:00"), new Date("2026-12-24T18:30:05+02:00"));
    expect(dataAsOf(fx.path)).toBe("2026-12-24T18:30:05+02:00");
  });

  it("uses the database file alone when there is no -wal", () => {
    fx = createFixture();
    fx.db.close();
    utimesSync(fx.path, new Date("2026-06-15T12:00:00+03:00"), new Date("2026-06-15T12:00:00+03:00"));
    expect(dataAsOf(fx.path)).toBe("2026-06-15T12:00:00+03:00");
  });
});
