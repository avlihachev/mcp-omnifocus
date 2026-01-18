export interface OmniFocusTask {
  id: string;
  name: string;
  note?: string;
  project?: string;
  flagged?: boolean;
  dueDate?: string;
  completed?: boolean;
}

export interface CreateTaskInput {
  name: string;
  note?: string;
  project?: string;
  flagged?: boolean;
  dueDate?: string;
}

export interface UpdateTaskInput {
  taskId: string;
  name?: string;
  note?: string;
  flagged?: boolean;
  dueDate?: string;
}

export type TaskFilter = "flagged" | "due_today" | "all" | "completed";

export interface GetTasksInput {
  filter?: TaskFilter;
}

export interface CompleteTaskInput {
  taskId: string;
}

export type OmniFocusVersion = "pro" | "standard";

export interface OmniFocusConfig {
  directSqlAccess: boolean;
  taskLimit: number;
}

export const DEFAULT_TASK_LIMIT = 500;

export interface OmniFocusProvider {
  config: OmniFocusConfig;
  setConfig(config: Partial<OmniFocusConfig>): void;
  version: OmniFocusVersion;
  getTasks(filter?: TaskFilter): Promise<OmniFocusTask[]>;
  createTask(input: CreateTaskInput): Promise<{ success: boolean; taskId?: string; warning?: string }>;
  updateTask(input: UpdateTaskInput): Promise<{ success: boolean; warning?: string }>;
  completeTask(taskId: string): Promise<{ success: boolean; warning?: string }>;
  getProjects(): Promise<string[]>;
}
