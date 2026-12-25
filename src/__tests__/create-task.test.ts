import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AmbiguousProjectError,
  ProjectNotFoundError,
  buildAddUrl,
  createTask,
  resolveProject,
  type CreateTaskDeps,
} from "../create-task.js";
import { addFolder, addProject, addTask, createFixture, type Fixture } from "./helpers/fixture.js";

let fx: Fixture;
beforeEach(() => {
  fx = createFixture();
});
afterEach(() => fx.close());

const start = new Date("2026-12-24T12:00:00+02:00");

function depsWith(openUrl: (url: string) => Promise<void>, overrides: Partial<CreateTaskDeps> = {}): CreateTaskDeps {
  let clock = start.getTime();
  return {
    dbPath: fx.path,
    openUrl,
    now: () => new Date(clock),
    sleep: async (ms) => {
      clock += ms;
    },
    ...overrides,
  };
}

describe("buildAddUrl", () => {
  it("encodes every parameter, with spaces as %20", () => {
    expect(
      buildAddUrl({
        name: "Buy milk & eggs #2 100% a+b\nline 🙂",
        note: "n",
        flagged: true,
        dueDate: "2026-12-31",
        deferDate: "2026-12-30",
        estimatedMinutes: 30,
        tags: ["Errand run"],
        project: "Alpha",
      }),
    ).toBe(
      "omnifocus:///add?name=Buy%20milk%20%26%20eggs%20%232%20100%25%20a%2Bb%0Aline%20%F0%9F%99%82&note=n&autosave=true&flag=true&due=2026-12-31&defer=2026-12-30&estimate=30m&context=Errand%20run&project=Alpha",
    );
  });

  it("sends only the name and autosave for a bare task", () => {
    expect(buildAddUrl({ name: "x" })).toBe("omnifocus:///add?name=x&autosave=true");
  });

  it("sends a date with a time in the form OmniFocus was seen to accept, whichever separator came in", () => {
    const expected = "omnifocus:///add?name=x&autosave=true&due=2026-12-31%2015%3A30&defer=2026-12-30%2009%3A15";
    expect(buildAddUrl({ name: "x", dueDate: "2026-12-31 15:30", deferDate: "2026-12-30 09:15" })).toBe(expected);
    expect(buildAddUrl({ name: "x", dueDate: "2026-12-31T15:30", deferDate: "2026-12-30T09:15" })).toBe(expected);
  });

  it("does not flag when flagged is false", () => {
    expect(buildAddUrl({ name: "x", flagged: false })).toBe("omnifocus:///add?name=x&autosave=true");
  });

  it("produces a URL whose decoded name is the original text", () => {
    const name = "Buy milk & eggs #2 100% a+b = c ? d / 'q' \"z\"\nline 🙂 Купить";
    const query = buildAddUrl({ name }).slice("omnifocus:///add?".length);
    const decoded = Object.fromEntries(query.split("&").map((pair) => pair.split("=").map(decodeURIComponent)));
    expect(decoded.name).toBe(name);
    expect(query).not.toMatch(/[ +#\n]/);
  });
});

describe("resolveProject", () => {
  it("finds an active project ignoring case and returns its stored name", () => {
    addProject(fx.db, { id: "p1", name: "Alpha" });
    expect(resolveProject(fx.db, "alpha")).toEqual({ id: "p1", name: "Alpha" });
  });

  it("ignores case outside ASCII", () => {
    addProject(fx.db, { id: "p1", name: "Ärenden Дом" });
    expect(resolveProject(fx.db, "äRENDEN дом")).toEqual({ id: "p1", name: "Ärenden Дом" });
  });

  it("rejects an unknown name and points to the projects tool", () => {
    addProject(fx.db, { id: "p1", name: "Alpha" });
    expect(() => resolveProject(fx.db, "Beta")).toThrow(ProjectNotFoundError);
    expect(() => resolveProject(fx.db, "Beta")).toThrow(
      'No project named "Beta" among projects that are not completed or dropped. ' +
        "Use omnifocus_get_projects to see project names.",
    );
  });

  it("does not match finished or dropped projects", () => {
    addProject(fx.db, { id: "p1", name: "Alpha", status: "done" });
    addProject(fx.db, { id: "p2", name: "Alpha", status: "dropped" });
    expect(() => resolveProject(fx.db, "Alpha")).toThrow(ProjectNotFoundError);
  });

  it("matches a project that is neither completed nor dropped, whatever its status is called", () => {
    addProject(fx.db, { id: "p1", name: "Paused", status: "inactive" });
    expect(resolveProject(fx.db, "paused")).toEqual({ id: "p1", name: "Paused" });
  });

  it("rejects a name shared by several active projects and lists their folders", () => {
    addFolder(fx.db, { id: "f1", name: "Work" });
    addFolder(fx.db, { id: "f2", name: "Home" });
    addProject(fx.db, { id: "p1", name: "Alpha", folder: "f1" });
    addProject(fx.db, { id: "p2", name: "Alpha", folder: "f2" });
    expect(() => resolveProject(fx.db, "Alpha")).toThrow(AmbiguousProjectError);
    expect(() => resolveProject(fx.db, "Alpha")).toThrow(/Work/);
    expect(() => resolveProject(fx.db, "Alpha")).toThrow(/Home/);
  });
});

describe("createTask", () => {
  it("returns the id of the row this call created, not an older namesake", async () => {
    addTask(fx.db, { id: "old", name: "Same", inbox: true, added: "2026-12-01T10:00:00+02:00" });
    const openUrl = async () => {
      addTask(fx.db, { id: "new", name: "Same", inbox: true, added: "2026-12-24T12:00:01+02:00" });
    };
    const r = await createTask({ name: "Same" }, depsWith(openUrl));
    expect(r).toEqual({ success: true, taskId: "new", link: "omnifocus:///task/new" });
  });

  it("opens the URL built from the input", async () => {
    const opened: string[] = [];
    await createTask(
      { name: "Buy milk", flagged: true },
      depsWith(async (url) => void opened.push(url), { pollTimeoutMs: 100 }),
    );
    expect(opened).toEqual(["omnifocus:///add?name=Buy%20milk&autosave=true&flag=true"]);
  });

  it("finds a row that appears only after a few polls", async () => {
    let clock = start.getTime();
    let polls = 0;
    const r = await createTask(
      { name: "Late" },
      {
        dbPath: fx.path,
        openUrl: async () => {},
        now: () => new Date(clock),
        sleep: async (ms) => {
          clock += ms;
          polls += 1;
          if (polls === 3) addTask(fx.db, { id: "late", name: "Late", inbox: true, added: "2026-12-24T12:00:00+02:00" });
        },
      },
    );
    expect(r.taskId).toBe("late");
  });

  it("finds a name with special characters and a line break, stored as sent apart from outer spaces", async () => {
    const name = "  Buy milk & eggs #2 100% a+b = c ? 🙂\nsecond line ";
    const openUrl = async () => {
      addTask(fx.db, { id: "s", name: name.trim(), inbox: true, added: "2026-12-24T12:00:01+02:00" });
    };
    expect((await createTask({ name }, depsWith(openUrl))).taskId).toBe("s");
  });

  it("does not take a row whose name differs inside for the new task", async () => {
    const openUrl = async () => {
      addTask(fx.db, { id: "other", name: "Buy milk now", inbox: true, added: "2026-12-24T12:00:01+02:00" });
    };
    const r = await createTask({ name: "Buy milk\nnow" }, depsWith(openUrl, { pollTimeoutMs: 100 }));
    expect(r.taskId).toBeUndefined();
  });

  it("reports when the row does not appear", async () => {
    const r = await createTask({ name: "Ghost" }, depsWith(async () => {}, { pollTimeoutMs: 100 }));
    expect(r).toEqual({
      success: true,
      warning:
        "Task was sent to OmniFocus but is not visible in the database yet. " +
        "Do not send it again; look for it with omnifocus_get_tasks first.",
    });
  });

  it("does not take a namesake added a second before the call for the new task", async () => {
    addTask(fx.db, { id: "old", name: "Same", inbox: true, added: "2026-12-24T11:59:59+02:00" });
    const r = await createTask({ name: "Same" }, depsWith(async () => {}, { pollTimeoutMs: 100 }));
    expect(r.taskId).toBeUndefined();
    expect(r.warning).toMatch(/not visible/);
  });

  it("waits for its own row when a namesake was created just before", async () => {
    addTask(fx.db, { id: "old", name: "Same", inbox: true, added: "2026-12-24T11:59:58.500+02:00" });
    let clock = start.getTime();
    let polls = 0;
    const r = await createTask(
      { name: "Same" },
      {
        dbPath: fx.path,
        openUrl: async () => {},
        now: () => new Date(clock),
        sleep: async (ms) => {
          clock += ms;
          polls += 1;
          if (polls === 3) addTask(fx.db, { id: "new", name: "Same", inbox: true, added: "2026-12-24T12:00:00+02:00" });
        },
      },
    );
    expect(r.taskId).toBe("new");
  });

  it("does not take a project row or an older row for the new task", async () => {
    addProject(fx.db, { id: "p9", name: "Ghost" });
    addTask(fx.db, { id: "old", name: "Ghost", inbox: true, added: "2026-12-24T11:59:00+02:00" });
    const r = await createTask({ name: "Ghost" }, depsWith(async () => {}, { pollTimeoutMs: 100 }));
    expect(r.taskId).toBeUndefined();
  });

  it("does not open anything for an unknown project", async () => {
    let opened = 0;
    const openUrl = async () => {
      opened += 1;
    };
    await expect(createTask({ name: "x", project: "Nope" }, depsWith(openUrl))).rejects.toThrow(ProjectNotFoundError);
    expect(opened).toBe(0);
  });

  it("sends the stored project name and returns the task created in it", async () => {
    addProject(fx.db, { id: "p1", name: "Alpha" });
    const opened: string[] = [];
    const openUrl = async (url: string) => {
      opened.push(url);
      addTask(fx.db, { id: "n", name: "x", project: "p1", added: "2026-12-24T12:00:01+02:00" });
    };
    const r = await createTask({ name: "x", project: "ALPHA" }, depsWith(openUrl));
    expect(opened[0]).toMatch(/&project=Alpha$/);
    expect(r).toEqual({ success: true, taskId: "n", link: "omnifocus:///task/n" });
  });

  it("warns when the task lands in the inbox instead of the requested project", async () => {
    addProject(fx.db, { id: "p1", name: "Alpha" });
    const openUrl = async () => {
      addTask(fx.db, { id: "n", name: "x", inbox: true, added: "2026-12-24T12:00:01+02:00" });
    };
    const r = await createTask({ name: "x", project: "alpha" }, depsWith(openUrl));
    expect(r.taskId).toBe("n");
    expect(r.warning).toBe('Task was created in the inbox instead of "Alpha".');
  });

  it("warns with the actual project when the task lands in another one", async () => {
    addProject(fx.db, { id: "p1", name: "Alpha" });
    addProject(fx.db, { id: "p2", name: "Beta" });
    const openUrl = async () => {
      addTask(fx.db, { id: "n", name: "x", project: "p2", added: "2026-12-24T12:00:01+02:00" });
    };
    const r = await createTask({ name: "x", project: "Alpha" }, depsWith(openUrl));
    expect(r.warning).toBe('Task was created in "Beta" instead of "Alpha".');
  });

  it("still sends the task when the database cannot be read, and says it could not confirm", async () => {
    let opened = 0;
    const r = await createTask(
      { name: "x" },
      depsWith(
        async () => {
          opened += 1;
        },
        { dbPath: "/nonexistent/x.db" },
      ),
    );
    expect(opened).toBe(1);
    expect(r.success).toBe(true);
    expect(r.taskId).toBeUndefined();
    expect(r.warning).toMatch(/could not be confirmed.*not found/);
    expect(r.warning).toMatch(/Do not send it again/);
  });

  it("still sends the task when the file at the database path is not a database", async () => {
    const notADatabase = join(dirname(fx.path), "garbage.db");
    writeFileSync(notADatabase, "this is not sqlite".repeat(100));
    let opened = 0;
    const r = await createTask(
      { name: "x" },
      depsWith(
        async () => {
          opened += 1;
        },
        { dbPath: notADatabase, pollTimeoutMs: 100 },
      ),
    );
    expect(opened).toBe(1);
    expect(r.success).toBe(true);
    expect(r.taskId).toBeUndefined();
    expect(r.warning).toMatch(/Do not send it again/);
  });

  it("masks the home directory in the reason it could not confirm", async () => {
    const r = await createTask(
      { name: "x" },
      depsWith(async () => {}, { dbPath: "/Users/someone/nowhere/OmniFocusDatabase.db" }),
    );
    expect(r.warning).toContain("/Users/***/nowhere/OmniFocusDatabase.db");
    expect(r.warning).not.toContain("someone");
  });
});
