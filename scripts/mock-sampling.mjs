import { spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";

const cliPath = path.resolve("node_modules/@anna-ai/cli/dist/cli.js");
const args = [
  "executa",
  "dev",
  "--dir",
  "executas/mini-notes-summarizer",
  "--mock-sampling",
  "fixtures/sampling.jsonl",
  "--invoke",
  "summarize",
  "--args",
  JSON.stringify({ notes: ["Fix the login bug", "Prepare the workshop outline"] }),
  "--json",
];

const child = spawn(process.execPath, [cliPath, ...args], {
  cwd: process.cwd(),
  env: process.env,
  stdio: "inherit",
  windowsHide: true,
});

child.on("error", (error) => {
  console.error(error);
  process.exitCode = 1;
});
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
