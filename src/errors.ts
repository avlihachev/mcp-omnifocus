import { ZodError } from "zod";

export function sanitizeErrorMessage(error: unknown): string {
  if (error instanceof ZodError) {
    return error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
  }
  if (error instanceof Error) {
    return error.message
      .replace(/\/Users\/[^/\s]+/g, "/Users/***")
      .replace(/\/home\/[^/\s]+/g, "/home/***")
      .replace(/^\s+at .+:\d+:\d+\)?$/gm, "")
      .trim();
  }
  return "An unexpected error occurred";
}
