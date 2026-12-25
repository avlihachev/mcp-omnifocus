import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_TASK_LIMIT, MAX_NOTE_LENGTH, queryTasks } from "../db/tasks.js";
import type { TaskQuery } from "../types.js";
import { addFolder, addProject, addTag, addTask, createFixture, tagTask, type Fixture } from "./helpers/fixture.js";

const now = new Date("2026-12-24T12:00:00+02:00");

describe("queryTasks", () => {
  let fx: Fixture;
  const ids = (query: TaskQuery) => queryTasks(fx.db, query, now).tasks.map((t) => t.id);
  const task = (id: string, query: TaskQuery = {}) => queryTasks(fx.db, query, now).tasks.find((t) => t.id === id)!;

  beforeAll(() => {
    fx = createFixture();
    const db = fx.db;
    addFolder(db, { id: "f1", name: "Work" });
    addProject(db, { id: "p1", name: "Alpha", folder: "f1" });
    addProject(db, { id: "p2", name: "Done one", status: "done" });
    addProject(db, { id: "p3", name: "Dropped one", status: "dropped" });
    addTag(db, { id: "g1", name: "Errand" });
    addTag(db, { id: "g2", name: "Home" });
    addTask(db, { id: "a", name: "Due today", project: "p1", due: "2026-12-24T23:59:00+02:00" });
    addTask(db, { id: "b", name: "Due tomorrow 00:00", project: "p1", due: "2026-12-25T00:00:00+02:00" });
    addTask(db, { id: "c", name: "Overdue flagged", project: "p1", due: "2026-12-20T10:00:00+02:00", flagged: true });
    addTask(db, { id: "d", name: "Blocked", project: "p1", blocked: true });
    addTask(db, { id: "e", name: "Deferred", project: "p1", deferredBlocked: true, defer: "2027-01-10T09:00:00+02:00" });
    addTask(db, { id: "f", name: "Inbox 100% _x", inbox: true, note: "milk", estimatedMinutes: 30 });
    addTask(db, { id: "g.1.2", name: "Repeat", project: "p1", repeatRule: "FREQ=WEEKLY;BYDAY=FR", repeatMethod: "from-completion" });
    addTask(db, { id: "h", name: "Sub", project: "p1", parent: "a" });
    addTask(db, { id: "i", name: "Done", project: "p1", completed: "2026-12-23T10:00:00+02:00" });
    addTask(db, { id: "j", name: "Dropped", project: "p1", dropped: "2026-12-01T10:00:00+02:00" });
    addTask(db, { id: "k", name: "In done project", project: "p2", containerCompleted: "2026-11-01T10:00:00+02:00" });
    addTask(db, { id: "l", name: "In dropped project", project: "p3", containerDropped: "2026-11-01T10:00:00+02:00" });
    addTask(db, { id: "m", name: "Old UTC text", project: "p1", due: "2026-12-26T09:10:00+02:00", dueText: "2026-12-26T07:10:00.000Z" });
    tagTask(db, "a", "g2");
    tagTask(db, "a", "g1");
  });
  afterAll(() => fx.close());

  it("lists remaining actions by default, dated first, without project rows or finished work", () => {
    expect(ids({})).toEqual(["c", "a", "b", "m", "d", "e", "f", "g.1.2", "h"]);
    expect(queryTasks(fx.db, {}, now).total).toBe(9);
    expect(ids({ filter: "all" })).toEqual(ids({}));
  });

  it("leaves blocked and deferred actions out of available", () => {
    expect(ids({ filter: "available" })).toEqual(["c", "a", "b", "m", "f", "g.1.2", "h"]);
  });

  it("filters flagged, due today, overdue, inbox and completed", () => {
    expect(ids({ filter: "flagged" })).toEqual(["c"]);
    expect(ids({ filter: "due_today" })).toEqual(["a"]);
    expect(ids({ filter: "overdue" })).toEqual(["c"]);
    expect(ids({ filter: "inbox" })).toEqual(["f"]);
    expect(ids({ filter: "completed" })).toEqual(["i"]);
  });

  it("combines project and tag with the filter, ignoring case", () => {
    expect(ids({ project: "alpha", filter: "flagged" })).toEqual(["c"]);
    expect(ids({ tag: "errand" })).toEqual(["a"]);
    expect(ids({ project: "Alph" })).toEqual([]);
  });

  it("searches name and note literally", () => {
    expect(ids({ search: "100%" })).toEqual(["f"]);
    expect(ids({ search: "_x" })).toEqual(["f"]);
    expect(ids({ search: "MILK" })).toEqual(["f"]);
    expect(ids({ search: "%" })).toEqual(["f"]);
    expect(ids({ search: "_" })).toEqual(["f"]);
  });

  it("applies the limit after counting", () => {
    const result = queryTasks(fx.db, { limit: 2 }, now);
    expect(result.count).toBe(2);
    expect(result.total).toBe(9);
    expect(result.tasks.map((t) => t.id)).toEqual(["c", "a"]);
    expect(DEFAULT_TASK_LIMIT).toBe(100);
  });

  it("returns a task with its project, tags in task order and local dates, omitting absent values", () => {
    expect(task("a")).toEqual({
      id: "a",
      name: "Due today",
      project: "Alpha",
      tags: ["Home", "Errand"],
      flagged: false,
      dueDate: "2026-12-24T23:59:00+02:00",
      inInbox: false,
      completed: false,
      link: "omnifocus:///task/a",
    });
  });

  it("takes the due date from the numeric column when the text one is old UTC", () => {
    expect(task("m").dueDate).toBe("2026-12-26T09:10:00+02:00");
  });

  it("reports a parent only when it is an action", () => {
    expect(task("h").parentTaskId).toBe("a");
    expect(task("a").parentTaskId).toBeUndefined();
  });

  it("keeps ids with dots and returns the repeat rule", () => {
    expect(task("g.1.2").repeat).toEqual({ rule: "FREQ=WEEKLY;BYDAY=FR", method: "from-completion" });
    expect(task("g.1.2").link).toBe("omnifocus:///task/g.1.2");
  });

  it("returns inbox details", () => {
    const f = task("f");
    expect(f).toMatchObject({ estimatedMinutes: 30, note: "milk", inInbox: true });
    expect(f).not.toHaveProperty("project");
    expect(f).not.toHaveProperty("noteTruncated");
  });

  it("returns defer dates", () => {
    expect(task("e").deferDate).toBe("2027-01-10T09:00:00+02:00");
  });

  it("marks completed tasks and gives their completion date", () => {
    expect(task("i", { filter: "completed" })).toMatchObject({
      completed: true,
      completedDate: "2026-12-23T10:00:00+02:00",
    });
  });
});

describe("queryTasks edge cases", () => {
  let fx: Fixture | undefined;
  afterEach(() => {
    fx?.close();
    fx = undefined;
  });

  it("covers exactly the local day across a DST change", () => {
    fx = createFixture();
    addTask(fx.db, { id: "before", name: "1", inbox: true, due: "2026-03-28T23:59:00+02:00" });
    addTask(fx.db, { id: "first", name: "2", inbox: true, due: "2026-03-29T00:30:00+02:00" });
    addTask(fx.db, { id: "last", name: "3", inbox: true, due: "2026-03-29T23:30:00+03:00" });
    addTask(fx.db, { id: "after", name: "4", inbox: true, due: "2026-03-30T00:00:00+03:00" });
    const result = queryTasks(fx.db, { filter: "due_today" }, new Date("2026-03-29T12:00:00+03:00"));
    expect(result.tasks.map((t) => t.id)).toEqual(["first", "last"]);
  });

  it("cuts long notes and says so", () => {
    fx = createFixture();
    addTask(fx.db, { id: "long", name: "Long", inbox: true, note: "x".repeat(50_000) });
    addTask(fx.db, { id: "exact", name: "Exact", inbox: true, note: "y".repeat(MAX_NOTE_LENGTH) });
    const tasks = queryTasks(fx.db, {}, now).tasks;
    const long = tasks.find((t) => t.id === "long")!;
    const exact = tasks.find((t) => t.id === "exact")!;
    expect(long.note).toHaveLength(2000);
    expect(long.noteTruncated).toBe(true);
    expect(exact.note).toHaveLength(2000);
    expect(exact).not.toHaveProperty("noteTruncated");
  });

  it("matches project, tag and search case-insensitively outside ASCII", () => {
    fx = createFixture();
    addProject(fx.db, { id: "p1", name: "Ärenden Дом" });
    addTag(fx.db, { id: "g1", name: "Покупки" });
    addTask(fx.db, { id: "t1", name: "Купить МОЛОКО", project: "p1", note: "Äpple" });
    tagTask(fx.db, "t1", "g1");
    const ids = (query: TaskQuery) => queryTasks(fx!.db, query, now).tasks.map((t) => t.id);
    expect(ids({ project: "ärenden дом" })).toEqual(["t1"]);
    expect(ids({ tag: "ПОКУПКИ" })).toEqual(["t1"]);
    expect(ids({ search: "молоко" })).toEqual(["t1"]);
    expect(ids({ search: "äPPLE" })).toEqual(["t1"]);
  });

  it("puts flagged before unflagged at the same due time and orders names without regard to case", () => {
    fx = createFixture();
    addTask(fx.db, { id: "1", name: "b plain", inbox: true });
    addTask(fx.db, { id: "2", name: "A plain", inbox: true });
    addTask(fx.db, { id: "3", name: "z flagged", inbox: true, flagged: true });
    expect(queryTasks(fx.db, {}, now).tasks.map((t) => t.id)).toEqual(["3", "2", "1"]);
  });

  it("lists completed tasks newest first", () => {
    fx = createFixture();
    addTask(fx.db, { id: "old", name: "A", inbox: true, completed: "2026-12-01T10:00:00+02:00" });
    addTask(fx.db, { id: "new", name: "B", inbox: true, completed: "2026-12-20T10:00:00+02:00" });
    expect(queryTasks(fx.db, { filter: "completed" }, now).tasks.map((t) => t.id)).toEqual(["new", "old"]);
  });

  it("does not count tasks of an on-hold or dropped project as available", () => {
    fx = createFixture();
    addProject(fx.db, { id: "p1", name: "Paused", status: "inactive" });
    addTask(fx.db, { id: "t1", name: "Waiting", project: "p1" });
    expect(queryTasks(fx.db, { filter: "available" }, now).tasks).toEqual([]);
    expect(queryTasks(fx.db, {}, now).tasks.map((t) => t.id)).toEqual(["t1"]);
  });

  it("treats quotes in filter values as data", () => {
    fx = createFixture();
    addTask(fx.db, { id: "t1", name: "A", inbox: true });
    expect(queryTasks(fx.db, { project: "x' OR '1'='1", tag: "'; drop table Task; --" }, now).tasks).toEqual([]);
    expect(queryTasks(fx.db, {}, now).total).toBe(1);
  });
});
