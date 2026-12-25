import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addProject, addTask, cd, createFixture } from "./helpers/fixture.js";

describe("fixture database", () => {
  it("builds a database with the real schema and synthetic rows", () => {
    const fx = createFixture();
    addProject(fx.db, { id: "p1", name: "Alpha" });
    addTask(fx.db, { id: "t1", name: "First", project: "p1", due: "2026-12-31T11:10:00+02:00" });
    const row = fx.db
      .prepare("select effectiveDateDue d, dateDue txt, containingProjectInfo c from Task where persistentIdentifier = 't1'")
      .get();
    expect({ ...row }).toEqual({ d: 820401000, txt: "2026-12-31T11:10:00.000", c: "pi-p1" });
    expect(cd("2026-12-31T11:10:00+02:00")).toBe(820401000);
    fx.close();
  });

  it("creates a -wal file when asked", () => {
    const fx = createFixture({ wal: true });
    expect(existsSync(fx.path + "-wal")).toBe(true);
    fx.close();
  });

  it("is a WAL database that leaves no sidecar files once its connection closes", () => {
    const fx = createFixture();
    expect(fx.db.prepare("pragma journal_mode").get()).toMatchObject({ journal_mode: "wal" });
    fx.db.close();
    expect(existsSync(fx.path + "-wal")).toBe(false);
    expect(existsSync(fx.path + "-shm")).toBe(false);
    fx.close();
  });

  it("removes its temporary directory", () => {
    const fx = createFixture();
    fx.close();
    expect(existsSync(fx.path)).toBe(false);
  });
});
