import type { DatabaseSync } from "node:sqlite";
import { toCoreData } from "./dates.js";
import { fold } from "./db/fold.js";
import { DatabaseUnavailableError, withDatabase } from "./db/open.js";
import { queryProjects } from "./db/projects.js";
import { sanitizeErrorMessage } from "./errors.js";

export interface CreateTaskInput {
  name: string;
  note?: string;
  project?: string;
  flagged?: boolean;
  dueDate?: string;
  deferDate?: string;
  estimatedMinutes?: number;
  tags?: string[];
}

export interface CreateTaskResult {
  success: true;
  taskId?: string;
  link?: string;
  warning?: string;
}

export interface CreateTaskDeps {
  dbPath: string;
  openUrl(url: string): Promise<void>;
  now(): Date;
  sleep(ms: number): Promise<void>;
  pollTimeoutMs?: number;
  pollIntervalMs?: number;
}

export class ProjectNotFoundError extends Error {
  constructor(name: string) {
    super(
      `No project named "${name}" among projects that are not completed or dropped. ` +
        "Use omnifocus_get_projects to see project names.",
    );
    this.name = "ProjectNotFoundError";
  }
}

export class AmbiguousProjectError extends Error {
  constructor(name: string, folders: string[]) {
    super(
      `Several projects are named "${name}" (in: ${folders.join("; ")}). ` +
        "Create the task without a project or rename one of them.",
    );
    this.name = "AmbiguousProjectError";
  }
}

const DEFAULT_POLL_TIMEOUT_MS = 5000;
const DEFAULT_POLL_INTERVAL_MS = 50;
const CLOCK_SLACK_SECONDS = 2;
const FINISHED_STATUSES = new Set(["done", "dropped"]);
const DO_NOT_RESEND = "Do not send it again";

// "2026-12-31 15:30" is the form checked against OmniFocus 4.9.3; the T separator was not
function urlDate(value: string): string {
  return value.replace("T", " ");
}

export function buildAddUrl(input: CreateTaskInput): string {
  const params: [string, string][] = [["name", input.name]];
  if (input.note !== undefined) params.push(["note", input.note]);
  params.push(["autosave", "true"]);
  if (input.flagged) params.push(["flag", "true"]);
  if (input.dueDate !== undefined) params.push(["due", urlDate(input.dueDate)]);
  if (input.deferDate !== undefined) params.push(["defer", urlDate(input.deferDate)]);
  if (input.estimatedMinutes !== undefined) params.push(["estimate", `${input.estimatedMinutes}m`]);
  if (input.tags?.[0] !== undefined) params.push(["context", input.tags[0]]);
  if (input.project !== undefined) params.push(["project", input.project]);
  return `omnifocus:///add?${params.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("&")}`;
}

export function resolveProject(db: DatabaseSync, name: string): { id: string; name: string } {
  const wanted = fold(name);
  const matches = queryProjects(db, { status: "all" }).projects.filter(
    (project) => !FINISHED_STATUSES.has(project.status) && fold(project.name) === wanted,
  );
  if (matches.length === 0) throw new ProjectNotFoundError(name);
  if (matches.length > 1) {
    throw new AmbiguousProjectError(
      name,
      matches.map((project) => project.folder ?? "no folder"),
    );
  }
  return { id: matches[0].id, name: matches[0].name };
}

interface CreatedRow {
  id: string;
  name: string | null;
  projectId: string | null;
  projectName: string | null;
}

function comparable(name: string): string {
  return name.normalize("NFC").trim();
}

function recentActions(db: DatabaseSync, addedSince: number): CreatedRow[] {
  return db
    .prepare(
      `SELECT t.persistentIdentifier AS id, t.name AS name, pi.task AS projectId, project.name AS projectName
       FROM Task t
       LEFT JOIN ProjectInfo pi ON pi.pk = t.containingProjectInfo
       LEFT JOIN Task project ON project.persistentIdentifier = pi.task
       WHERE t.projectInfo IS NULL AND t.dateAdded >= ?
       ORDER BY t.dateAdded DESC`,
    )
    .all(addedSince) as unknown as CreatedRow[];
}

function recentActionIds(dbPath: string, addedSince: number): Set<string> {
  try {
    return withDatabase(dbPath, (db) => new Set(recentActions(db, addedSince).map((row) => row.id)));
  } catch {
    // sending the task does not depend on the database; the poll reports what is wrong with it
    return new Set();
  }
}

function findCreated(
  db: DatabaseSync,
  name: string,
  addedSince: number,
  existedBefore: Set<string>,
): CreatedRow | undefined {
  const wanted = comparable(name);
  return recentActions(db, addedSince).find(
    (row) => !existedBefore.has(row.id) && row.name !== null && comparable(row.name) === wanted,
  );
}

export async function createTask(input: CreateTaskInput, deps: CreateTaskDeps): Promise<CreateTaskResult> {
  const project =
    input.project === undefined
      ? undefined
      : withDatabase(deps.dbPath, (db) => resolveProject(db, input.project as string));

  const startedAt = deps.now();
  const addedSince = toCoreData(startedAt) - CLOCK_SLACK_SECONDS;
  // a namesake created moments ago is inside the slack window and must not be taken for the new task
  const existedBefore = recentActionIds(deps.dbPath, addedSince);
  await deps.openUrl(buildAddUrl({ ...input, project: project?.name }));

  const timeoutMs = deps.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
  const intervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;

  let created: CreatedRow | undefined;
  for (;;) {
    try {
      created = withDatabase(deps.dbPath, (db) => findCreated(db, input.name, addedSince, existedBefore));
    } catch (error) {
      if (error instanceof DatabaseUnavailableError) {
        return {
          success: true,
          warning:
            `Task was sent to OmniFocus but could not be confirmed: ${sanitizeErrorMessage(error)} ` +
            `${DO_NOT_RESEND} without checking OmniFocus.`,
        };
      }
    }
    if (created || deps.now().getTime() - startedAt.getTime() >= timeoutMs) break;
    await deps.sleep(intervalMs);
  }

  if (!created) {
    return {
      success: true,
      warning:
        "Task was sent to OmniFocus but is not visible in the database yet. " +
        `${DO_NOT_RESEND}; look for it with omnifocus_get_tasks first.`,
    };
  }
  const result: CreateTaskResult = {
    success: true,
    taskId: created.id,
    link: `omnifocus:///task/${created.id}`,
  };
  if (project && created.projectId !== project.id) {
    const actual = created.projectName === null ? "the inbox" : `"${created.projectName}"`;
    result.warning = `Task was created in ${actual} instead of "${project.name}".`;
  }
  return result;
}
