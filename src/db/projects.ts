import type { DatabaseSync } from "node:sqlite";
import { coreDataToLocalIso } from "../dates.js";
import type { ProjectRecord } from "../types.js";
import { registerFold } from "./fold.js";

interface ProjectRow {
  id: string;
  name: string | null;
  folder: string | null;
  status: string;
  remaining: number;
  available: number;
  due: number | null;
  flagged: number;
}

export function queryProjects(
  db: DatabaseSync,
  opts: { status?: "active" | "all" },
): { count: number; projects: ProjectRecord[] } {
  registerFold(db);
  const where = (opts.status ?? "active") === "active" ? "WHERE pi.effectiveStatus = 'active'" : "";
  const rows = db
    .prepare(
      `WITH RECURSIVE folderPath(id, path) AS (
         SELECT persistentIdentifier, name FROM Folder WHERE parent IS NULL
         UNION ALL
         SELECT f.persistentIdentifier, folderPath.path || ' / ' || f.name
         FROM Folder f JOIN folderPath ON f.parent = folderPath.id
       )
       SELECT t.persistentIdentifier AS id, t.name AS name, folderPath.path AS folder,
              pi.effectiveStatus AS status, pi.numberOfRemainingTasks AS remaining,
              pi.numberOfAvailableTasks AS available, t.effectiveDateDue AS due, t.effectiveFlagged AS flagged
       FROM ProjectInfo pi
       JOIN Task t ON t.persistentIdentifier = pi.task
       LEFT JOIN folderPath ON folderPath.id = pi.folder
       ${where}
       ORDER BY mcp_fold(t.name), t.persistentIdentifier`,
    )
    .all() as unknown as ProjectRow[];

  const projects = rows.map((row) => {
    const project: ProjectRecord = {
      id: row.id,
      name: row.name ?? "",
      status: row.status,
      remainingTasks: row.remaining,
      availableTasks: row.available,
      flagged: row.flagged === 1,
      link: `omnifocus:///task/${row.id}`,
    };
    if (row.folder !== null) project.folder = row.folder;
    const dueDate = coreDataToLocalIso(row.due);
    if (dueDate !== undefined) project.dueDate = dueDate;
    return project;
  });
  return { count: projects.length, projects };
}
