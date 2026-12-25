export type TaskFilter = "all" | "available" | "flagged" | "due_today" | "overdue" | "inbox" | "completed";

export interface TaskQuery {
  filter?: TaskFilter;
  project?: string;
  tag?: string;
  search?: string;
  limit?: number;
}

export interface TaskRecord {
  id: string;
  name: string;
  note?: string;
  noteTruncated?: true;
  project?: string;
  parentTaskId?: string;
  tags?: string[];
  flagged: boolean;
  dueDate?: string;
  deferDate?: string;
  plannedDate?: string;
  completedDate?: string;
  estimatedMinutes?: number;
  repeat?: { rule: string; method?: string };
  inInbox: boolean;
  completed: boolean;
  link: string;
}

export interface TaskList {
  count: number;
  total: number;
  tasks: TaskRecord[];
}
