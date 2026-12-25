import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_DB_PATH = join(
  homedir(),
  "Library/Group Containers/34YW5XSRB7.com.omnigroup.OmniFocus",
  "com.omnigroup.OmniFocus4/com.omnigroup.OmniFocusModel/OmniFocusDatabase.db",
);

export interface Config {
  dbPath: string;
  appleScriptEnabled: boolean;
}

function expandHome(path: string): string {
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  return {
    dbPath: env.OMNIFOCUS_DB_PATH ? expandHome(env.OMNIFOCUS_DB_PATH) : DEFAULT_DB_PATH,
    appleScriptEnabled: env.OMNIFOCUS_ENABLE_APPLESCRIPT === "1",
  };
}
