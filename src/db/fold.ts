import type { DatabaseSync } from "node:sqlite";

export function fold(text: string): string {
  return text.normalize("NFC").toLowerCase();
}

// sqlite's lower(), LIKE and NOCASE only fold ASCII letters
export function registerFold(db: DatabaseSync): void {
  db.function("mcp_fold", { deterministic: true }, (value) => (typeof value === "string" ? fold(value) : value));
}
