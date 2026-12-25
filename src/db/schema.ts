import type { DatabaseSync } from "node:sqlite";

export const REQUIRED_COLUMNS: Record<string, readonly string[]> = {
  Task: [
    "persistentIdentifier",
    "name",
    "plainTextNote",
    "projectInfo",
    "containingProjectInfo",
    "parent",
    "effectiveFlagged",
    "effectiveInInbox",
    "blocked",
    "blockedByFutureStartDate",
    "dateAdded",
    "dateCompleted",
    "effectiveDateCompleted",
    "effectiveDateHidden",
    "effectiveDateDue",
    "effectiveDateToStart",
    "effectiveDatePlanned",
    "estimatedMinutes",
    "repetitionRuleString",
    "repetitionScheduleTypeString",
  ],
  ProjectInfo: ["pk", "task", "effectiveStatus", "folder", "numberOfRemainingTasks", "numberOfAvailableTasks"],
  Context: ["persistentIdentifier", "name", "parent", "effectiveDateHidden", "remainingTaskCount", "availableTaskCount"],
  TaskToTag: ["task", "tag", "rankInTask"],
  Folder: ["persistentIdentifier", "name", "parent"],
};

export function findMissingColumns(db: DatabaseSync): string[] {
  const columnsOf = db.prepare("select name from pragma_table_info(?)");
  const missing: string[] = [];
  for (const [table, required] of Object.entries(REQUIRED_COLUMNS)) {
    const present = new Set(columnsOf.all(table).map((row) => row.name));
    for (const column of required) {
      if (!present.has(column)) missing.push(`${table}.${column}`);
    }
  }
  return missing;
}
