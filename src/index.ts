#!/usr/bin/env node

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import { runAppleScript } from "./applescript.js";
import { loadConfig } from "./config.js";
import { createServer } from "./server.js";

const require = createRequire(import.meta.url);
const { version } = require("../package.json") as { version: string };
const execFileAsync = promisify(execFile);

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const server = createServer({
    config,
    version,
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    openUrl: async (url) => {
      // -g keeps OmniFocus in the background
      await execFileAsync("open", ["-g", url]);
    },
    runAppleScript,
  });
  await server.connect(new StdioServerTransport());
  console.error(
    `mcp-omnifocus ${version} running on stdio (AppleScript writes ${config.appleScriptEnabled ? "enabled" : "disabled"})`,
  );
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
