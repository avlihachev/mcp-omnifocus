import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { coreDataToLocalIso, localDayRange, toCoreData } from "../dates.js";
import type { TaskFilter, TaskList, TaskQuery, TaskRecord } from "../types.js";
import { fold, registerFold } from "./fold.js";

export const DEFAULT_TASK_LIMIT = 100;
export const MAX_NOTE_LENGTH = 2000;

const REMAINING = "t.effectiveDateCompleted IS NULL AND t.effectiveDateHidden IS NULL";

const FROM = `
  FROM Task t
  LEFT JOIN ProjectInfo pi ON pi.pk = t.containingProjectInfo
  LEFT JOIN Task project ON project.persistentIdentifier = pi.task
  LEFT JOIN Task parent ON parent.persistentIdentifier = t.parent`;

interface TaskRow {
  id: string;
  name: string | null;
  note: string | null;
  noteTruncated: number | null;
  project: string | null;
  parentTaskId: string | null;
  flagged: number;
  due: number | null;
  defer: number | null;
  planned: number | null;
  completedAt: number | null;
  effectiveCompleted: number | null;
  estimatedMinutes: number | null;
  repeatRule: string | null;
  repeatMethod: string | null;
  inInbox: number;
}

function filterCondition(filter: TaskFilter, now: Date): { sql: string; params: SQLInputValue[] } {
  switch (filter) {
    case "all":
      return { sql: REMAINING, params: [] };
    case "available":
      return {
        sql: `${REMAINING} AND t.blocked = 0 AND t.blockedByFutureStartDate = 0
              AND (t.effectiveInInbox = 1 OR pi.effectiveStatus = 'active')`,
        params: [],
      };
    case "flagged":
      return { sql: `${REMAINING} AND t.effectiveFlagged = 1`, params: [] };
    case "due_today": {
      const { start, end } = localDayRange(now);
      return { sql: `${REMAINING} AND t.effectiveDateDue >= ? AND t.effectiveDateDue < ?`, params: [start, end] };
    }
    case "overdue":
      return { sql: `${REMAINING} AND t.effectiveDateDue < ?`, params: [toCoreData(now)] };
    case "inbox":
      return { sql: `${REMAINING} AND t.effectiveInInbox = 1`, params: [] };
    case "completed":
      return { sql: "t.dateCompleted IS NOT NULL", params: [] };
  }
}

function toRecord(row: TaskRow, tags: string[] | undefined): TaskRecord {
  const record: TaskRecord = {
    id: row.id,
    name: row.name ?? "",
    flagged: row.flagged === 1,
    inInbox: row.inInbox === 1,
    completed: row.effectiveCompleted !== null,
    link: `omnifocus:///task/${row.id}`,
  };
  if (row.note) record.note = row.note;
  if (row.noteTruncated === 1) record.noteTruncated = true;
  if (row.project !== null) record.project = row.project;
  if (row.parentTaskId !== null) record.parentTaskId = row.parentTaskId;
  if (tags) record.tags = tags;
  const dates = {
    dueDate: coreDataToLocalIso(row.due),
    deferDate: coreDataToLocalIso(row.defer),
    plannedDate: coreDataToLocalIso(row.planned),
    completedDate: coreDataToLocalIso(row.completedAt ?? row.effectiveCompleted),
  };
  for (const [key, value] of Object.entries(dates) as [keyof typeof dates, string | undefined][]) {
    if (value !== undefined) record[key] = value;
  }
  if (row.estimatedMinutes !== null) record.estimatedMinutes = row.estimatedMinutes;
  if (row.repeatRule) {
    record.repeat = row.repeatMethod ? { rule: row.repeatRule, method: row.repeatMethod } : { rule: row.repeatRule };
  }
  return record;
}

function tagsByTask(db: DatabaseSync, taskIds: string[]): Map<string, string[]> {
  const rows = db
    .prepare(
      `SELECT tt.task AS task, c.name AS name
       FROM TaskToTag tt JOIN Context c ON c.persistentIdentifier = tt.tag
       WHERE tt.task IN (SELECT value FROM json_each(?))
       ORDER BY tt.task, tt.rankInTask`,
    )
    .all(JSON.stringify(taskIds)) as unknown as { task: string; name: string | null }[];
  const result = new Map<string, string[]>();
  for (const row of rows) {
    if (row.name === null) continue;
    const names = result.get(row.task) ?? [];
    names.push(row.name);
    result.set(row.task, names);
  }
  return result;
}

export function queryTasks(db: DatabaseSync, query: TaskQuery, now: Date): TaskList {
  registerFold(db);
  const filter = query.filter ?? "all";
  const base = filterCondition(filter, now);
  const conditions = ["t.projectInfo IS NULL", base.sql];
  const params = [...base.params];

  if (query.project !== undefined) {
    conditions.push("mcp_fold(project.name) = ?");
    params.push(fold(query.project));
  }
  if (query.tag !== undefined) {
    conditions.push(
      `EXISTS (SELECT 1 FROM TaskToTag tt JOIN Context c ON c.persistentIdentifier = tt.tag
               WHERE tt.task = t.persistentIdentifier AND mcp_fold(c.name) = ?)`,
    );
    params.push(fold(query.tag));
  }
  if (query.search !== undefined) {
    conditions.push("(instr(mcp_fold(t.name), ?) > 0 OR instr(mcp_fold(t.plainTextNote), ?) > 0)");
    params.push(fold(query.search), fold(query.search));
  }

  const where = `WHERE ${conditions.join(" AND ")}`;
  const order =
    filter === "completed"
      ? "t.dateCompleted DESC, t.persistentIdentifier"
      : "t.effectiveDateDue IS NULL, t.effectiveDateDue, t.effectiveFlagged DESC, mcp_fold(t.name), t.persistentIdentifier";

  const { total } = db.prepare(`SELECT count(*) AS total ${FROM} ${where}`).get(...params) as { total: number };
  const rows = db
    .prepare(
      `SELECT t.persistentIdentifier AS id, t.name AS name,
              substr(t.plainTextNote, 1, ${MAX_NOTE_LENGTH}) AS note,
              length(t.plainTextNote) > ${MAX_NOTE_LENGTH} AS noteTruncated,
              project.name AS project,
              CASE WHEN parent.projectInfo IS NULL THEN parent.persistentIdentifier END AS parentTaskId,
              t.effectiveFlagged AS flagged, t.effectiveDateDue AS due, t.effectiveDateToStart AS defer,
              t.effectiveDatePlanned AS planned, t.dateCompleted AS completedAt,
              t.effectiveDateCompleted AS effectiveCompleted, t.estimatedMinutes AS estimatedMinutes,
              t.repetitionRuleString AS repeatRule, t.repetitionScheduleTypeString AS repeatMethod,
              t.effectiveInInbox AS inInbox
       ${FROM} ${where} ORDER BY ${order} LIMIT ?`,
    )
    .all(...params, query.limit ?? DEFAULT_TASK_LIMIT) as unknown as TaskRow[];

  const tags = tagsByTask(
    db,
    rows.map((row) => row.id),
  );
  const tasks = rows.map((row) => toRecord(row, tags.get(row.id)));
  return { count: tasks.length, total, tasks };
}
