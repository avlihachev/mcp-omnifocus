import { spawn } from "node:child_process";

export interface UpdateTaskInput {
  taskId: string;
  name?: string;
  note?: string;
  flagged?: boolean;
  dueDate?: string;
}

export class AppleScriptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AppleScriptError";
  }
}

const DEFAULT_TIMEOUT_MS = 30_000;
const NOT_PRO_ERROR = "-1743";

export function escapeAppleScriptString(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
}

// AppleScript's date "<text>" coercion depends on the system locale, so the date is assembled from numbers
export function appleScriptDateLines(variable: string, isoDate: string): string[] {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) throw new AppleScriptError(`Date must be YYYY-MM-DD, got "${isoDate}".`);
  const [year, month, day] = match.slice(1).map(Number);
  return [
    `set ${variable} to current date`,
    `set day of ${variable} to 1`,
    `set year of ${variable} to ${year}`,
    `set month of ${variable} to ${month}`,
    `set day of ${variable} to ${day}`,
    `set time of ${variable} to 0`,
  ];
}

function taskScript(taskId: string, preamble: string[], body: string[]): string {
  return [
    ...preamble,
    'tell application "OmniFocus"',
    "  tell default document",
    `    set theTask to first flattened task whose id is "${escapeAppleScriptString(taskId)}"`,
    ...body.map((line) => `    ${line}`),
    "  end tell",
    "end tell",
  ].join("\n");
}

export function buildUpdateScript(input: UpdateTaskInput): string {
  const preamble = input.dueDate === undefined ? [] : appleScriptDateLines("d", input.dueDate);
  const body: string[] = [];
  if (input.name !== undefined) body.push(`set name of theTask to "${escapeAppleScriptString(input.name)}"`);
  if (input.note !== undefined) body.push(`set note of theTask to "${escapeAppleScriptString(input.note)}"`);
  if (input.flagged !== undefined) body.push(`set flagged of theTask to ${input.flagged}`);
  if (input.dueDate !== undefined) body.push("set due date of theTask to d");
  return taskScript(input.taskId, preamble, body);
}

export function buildCompleteScript(taskId: string): string {
  return taskScript(taskId, [], ["mark complete theTask"]);
}

export function runAppleScript(script: string, timeoutMs: number = DEFAULT_TIMEOUT_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("osascript", ["-"], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (data) => {
      stdout += data.toString();
    });
    child.stderr.on("data", (data) => {
      stderr += data.toString();
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new AppleScriptError(`OmniFocus did not answer within ${timeoutMs / 1000} s.`));
      } else if (code === 0) {
        resolve(stdout.trim());
      } else if (stderr.includes(NOT_PRO_ERROR)) {
        reject(new AppleScriptError("OmniFocus Pro is required to change tasks through AppleScript."));
      } else {
        reject(new AppleScriptError(`AppleScript failed: ${stderr.trim() || "unknown error"}`));
      }
    });

    child.stdin.end(script);
  });
}
