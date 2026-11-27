#!/usr/bin/env node

import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";
import { startServer } from "../src/server.mjs";

const args = process.argv.slice(2);

function readArg(name, fallback = undefined) {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

const port = Number(readArg("--port", process.env.LC_PORT || 4317));
const host = readArg("--host", process.env.LC_HOST || "127.0.0.1");
const workspace = path.resolve(readArg("--workspace", process.env.LC_WORKSPACE || process.cwd()));
const dataDir = path.resolve(readArg("--data-dir", process.env.LC_DATA_DIR || path.join(workspace, ".lc-harness")));
const shouldOpen = args.includes("--open");

const app = await startServer({ host, port, workspace, dataDir });

console.log("");
console.log("  LC HARNESS");
console.log(`  Local:     ${app.url}`);
console.log(`  Workspace: ${workspace}`);
console.log(`  Data:      ${dataDir}`);
console.log("");
console.log("  Press Ctrl+C to stop.");

if (shouldOpen) {
  const opener =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", app.url]]
      : process.platform === "darwin"
        ? ["open", [app.url]]
        : ["xdg-open", [app.url]];
  const child = spawn(opener[0], opener[1], {
    detached: true,
    stdio: "ignore",
    windowsHide: true
  });
  child.unref();
}

const shutdown = () => {
  app.close().finally(() => process.exit(0));
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
