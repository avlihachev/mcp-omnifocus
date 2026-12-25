import type { DatabaseSync } from "node:sqlite";
import type { TagRecord } from "../types.js";
import { registerFold } from "./fold.js";

interface TagRow {
  id: string;
  name: string | null;
  parent: string | null;
  remaining: number;
  available: number;
}

export function queryTags(db: DatabaseSync): { count: number; tags: TagRecord[] } {
  registerFold(db);
  const rows = db
    .prepare(
      `SELECT c.persistentIdentifier AS id, c.name AS name, parent.name AS parent,
              c.remainingTaskCount AS remaining, c.availableTaskCount AS available
       FROM Context c LEFT JOIN Context parent ON parent.persistentIdentifier = c.parent
       WHERE c.effectiveDateHidden IS NULL
       ORDER BY mcp_fold(c.name), c.persistentIdentifier`,
    )
    .all() as unknown as TagRow[];

  const tags = rows.map((row) => {
    const tag: TagRecord = {
      id: row.id,
      name: row.name ?? "",
      remainingTasks: row.remaining,
      availableTasks: row.available,
    };
    if (row.parent !== null) tag.parent = row.parent;
    return tag;
  });
  return { count: tags.length, tags };
}
