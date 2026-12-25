import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { queryProjects } from "../db/projects.js";
import { queryTags } from "../db/tags.js";
import { addFolder, addProject, addTag, createFixture, type Fixture } from "./helpers/fixture.js";

let fx: Fixture;
beforeEach(() => {
  fx = createFixture();
});
afterEach(() => fx.close());

describe("queryProjects", () => {
  beforeEach(() => {
    const db = fx.db;
    addFolder(db, { id: "f1", name: "Work" });
    addFolder(db, { id: "f2", name: "Clients", parent: "f1" });
    addProject(db, {
      id: "p1",
      name: "Beta",
      folder: "f2",
      remaining: 3,
      available: 2,
      due: "2026-12-31T11:10:00+02:00",
      flagged: true,
    });
    addProject(db, { id: "p2", name: "Alpha" });
    addProject(db, { id: "p3", name: "Old", status: "done" });
  });

  it("lists active projects by name", () => {
    const result = queryProjects(fx.db, {});
    expect(result.projects.map((p) => p.name)).toEqual(["Alpha", "Beta"]);
    expect(result.count).toBe(2);
  });

  it("returns a project with its folder path, counters and due date", () => {
    expect(queryProjects(fx.db, {}).projects[1]).toEqual({
      id: "p1",
      name: "Beta",
      folder: "Work / Clients",
      status: "active",
      remainingTasks: 3,
      availableTasks: 2,
      dueDate: "2026-12-31T11:10:00+02:00",
      flagged: true,
      link: "omnifocus:///task/p1",
    });
  });

  it("omits folder and due date when a project has none", () => {
    expect(queryProjects(fx.db, {}).projects[0]).toEqual({
      id: "p2",
      name: "Alpha",
      status: "active",
      remainingTasks: 0,
      availableTasks: 0,
      flagged: false,
      link: "omnifocus:///task/p2",
    });
  });

  it("includes finished projects when asked for all", () => {
    const result = queryProjects(fx.db, { status: "all" });
    expect(result.count).toBe(3);
    expect(result.projects.find((p) => p.id === "p3")?.status).toBe("done");
  });
});

describe("queryTags", () => {
  it("lists visible tags by name with their parent and counters", () => {
    addTag(fx.db, { id: "g1", name: "Home", remaining: 4, available: 1 });
    addTag(fx.db, { id: "g2", name: "Garden", parent: "g1" });
    addTag(fx.db, { id: "g3", name: "Hidden", hidden: true });
    expect(queryTags(fx.db)).toEqual({
      count: 2,
      tags: [
        { id: "g2", name: "Garden", parent: "Home", remainingTasks: 0, availableTasks: 0 },
        { id: "g1", name: "Home", remainingTasks: 4, availableTasks: 1 },
      ],
    });
  });
});
