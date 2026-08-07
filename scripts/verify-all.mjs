#!/usr/bin/env node

/**
 * verify-all.mjs — 完整验收脚本
 *
 * 逐项执行 REVISED_PLAN 中的"完成定义"检查。
 * 运行方式（在项目根目录）：
 *   node scripts/verify-all.mjs
 *
 * 要求：
 *   Node.js 22+, npm 11+, Go 1.22+
 *   依赖已安装（npm ci）
 */

import { execSync, spawn } from "node:child_process";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

// ------- helpers -------

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

let total = 0;
let passed = 0;
let failed = 0;

function step(label) {
  total += 1;
  process.stdout.write(`\n[${total}] ${label} … `);
}

function ok(msg = "OK") {
  passed += 1;
  process.stdout.write(`${msg}\n`);
}

function fail(msg) {
  failed += 1;
  process.stdout.write(`FAIL\n   → ${msg}\n`);
}

function run(cmd, args, opts = {}) {
  return spawn(cmd, args, { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], ...opts });
}

async function runToCompletion(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = run(cmd, args, opts);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c.toString()));
    child.stderr.on("data", (c) => (stderr += c.toString()));
    child.on("close", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(Object.assign(new Error(`${cmd} ${args.join(" ")} exited ${code}`), { stdout, stderr, code }));
    });
    child.on("error", reject);
  });
}

async function silentRun(cmd, args, opts = {}) {
  try {
    await runToCompletion(cmd, args, opts);
    return true;
  } catch {
    return false;
  }
}

async function fileExists(relative) {
  try {
    await stat(path.join(ROOT, relative));
    return true;
  } catch {
    return false;
  }
}

async function dirHasFiles(relative) {
  try {
    const files = await readdir(path.join(ROOT, relative));
    return files.length > 0;
  } catch {
    return false;
  }
}

// ------- main -------

async function main() {
  console.log("Mini Notes 验收脚本\n");

  // ------------------------------------------------------------------
  step("Node.js 可用");
  try {
    const v = execSync("node --version", { cwd: ROOT }).toString().trim();
    ok(v);
  } catch (e) {
    fail(e.message);
  }

  // ------------------------------------------------------------------
  step("npm 可用");
  try {
    const v = execSync("npm --version", { cwd: ROOT }).toString().trim();
    ok(v);
  } catch (e) {
    fail(e.message);
  }

  // ------------------------------------------------------------------
  step("Go 可用");
  try {
    const v = execSync("go version", { cwd: ROOT }).toString().trim();
    ok(v);
  } catch (e) {
    fail(e.message);
  }

  // ------------------------------------------------------------------
  step("node_modules 已安装");
  const hasNM = await dirHasFiles("node_modules");
  if (hasNM) {
    ok();
  } else {
    fail("请先运行 npm ci");
    console.log("\n缺少依赖，终止验证。");
    process.exit(1);
  }

  // ------------------------------------------------------------------
  step("manifest.json 存在且可解析");
  try {
    JSON.parse(await readFile(path.join(ROOT, "manifest.json"), "utf8"));
    ok();
  } catch (e) {
    fail(e.message);
  }

  // ------------------------------------------------------------------
  step("executa.json 存在且可解析");
  try {
    JSON.parse(await readFile(path.join(ROOT, "executas/mini-notes-summarizer/executa.json"), "utf8"));
    ok();
  } catch (e) {
    fail(e.message);
  }

  // ------------------------------------------------------------------
  step("fixtures/sampling.jsonl 存在");
  if (await fileExists("fixtures/sampling.jsonl")) ok();
  else fail("缺失");

  // ------------------------------------------------------------------
  step("src/ 目录存在且有多文件");
  if (await dirHasFiles("src")) ok();
  else fail("缺失");

  // ------------------------------------------------------------------
  step("tests/ 目录存在");
  if (await dirHasFiles("tests")) ok();
  else fail("缺失");

  // ------------------------------------------------------------------
  step("npm run typecheck");
  try {
    const r = await runToCompletion("npx", ["tsc", "--noEmit"]);
    ok();
  } catch (e) {
    const msg = e.stderr?.trim() || e.stdout?.trim() || e.message;
    fail(msg.substring(0, 200));
  }

  // ------------------------------------------------------------------
  step("npm run build");
  try {
    await runToCompletion("npm", ["run", "build"]);
    ok();
  } catch (e) {
    const msg = e.stderr?.trim() || e.stdout?.trim() || e.message;
    fail(msg.substring(0, 200));
  }

  // ------------------------------------------------------------------
  step("bundle/index.html 存在");
  if (await fileExists("bundle/index.html")) ok();
  else fail("缺失 — 构建可能未成功");

  // ------------------------------------------------------------------
  step("bundle/ 中有 assets");
  if (await dirHasFiles("bundle/assets")) ok();
  else fail("缺失 — Vite base:'./' 可能失效");

  // ------------------------------------------------------------------
  step("npm test (前端单元测试)");
  try {
    const r = await runToCompletion("npm", ["test"]);
    ok();
    // 打印测试摘要
    const lines = r.stdout.trim().split("\n");
    const summaryLine = lines.find((l) => /Tests\s+\d+/.test(l));
    if (summaryLine) console.log(`      ${summaryLine.trim()}`);
  } catch (e) {
    const stderr = e.stderr?.trim() || "";
    const stdout = e.stdout?.trim() || "";
    const snippet = (stderr || stdout).split("\n").slice(-8).join("\n");
    fail(snippet.substring(0, 400));
  }

  // ------------------------------------------------------------------
  step("anna-app validate --strict");
  try {
    await runToCompletion("npx", ["anna-app", "validate", "--strict"]);
    ok();
  } catch (e) {
    const stderr = e.stderr?.trim() || "";
    const stdout = e.stdout?.trim() || "";
    const snippet = (stderr || stdout).split("\n").slice(-5).join("\n");
    fail(snippet.substring(0, 400));
  }

  // ------------------------------------------------------------------
  step("Go test (Executa 单元测试)");
  try {
    const r = await runToCompletion("go", [
      "-C", "executas/mini-notes-summarizer",
      "test", "./...",
    ]);
    ok();
    const lines = r.stdout.trim().split("\n");
    const last = lines[lines.length - 1] || "";
    if (last.startsWith("ok")) console.log(`      ${last.trim()}`);
  } catch (e) {
    const stderr = e.stderr?.trim() || "";
    const stdout = e.stdout?.trim() || "";
    const snippet = (stderr || stdout).split("\n").slice(-8).join("\n");
    fail(snippet.substring(0, 400));
  }

  // ------------------------------------------------------------------
  step("Go vet (Executa 静态分析)");
  try {
    await runToCompletion("go", [
      "-C", "executas/mini-notes-summarizer",
      "vet", "./...",
    ]);
    ok();
  } catch (e) {
    const stderr = e.stderr?.trim() || "";
    const stdout = e.stdout?.trim() || "";
    const snippet = (stderr || stdout).split("\n").slice(-5).join("\n");
    fail(snippet.substring(0, 400));
  }

  // ------------------------------------------------------------------
  step("npm run test:protocol (完整 reverse-RPC)");
  try {
    const r = await runToCompletion("npm", ["run", "test:protocol"]);
    ok();
    const lines = r.stdout.trim().split("\n");
    const last = lines[lines.length - 1] || "";
    if (last.includes("passed")) console.log(`      ${last.trim()}`);
  } catch (e) {
    const stderr = e.stderr?.trim() || "";
    const stdout = e.stdout?.trim() || "";
    // protocol smoke 的错误通常在前面几行
    const snippet = (stderr || stdout).split("\n").slice(0, 10).join("\n");
    fail(snippet.substring(0, 500));
  }

  // ------------------------------------------------------------------
  step("npm run test:mock-sampling");
  try {
    const r = await runToCompletion("npm", ["run", "test:mock-sampling"]);
    ok();
    const output = r.stdout.trim() || r.stderr.trim() || "";
    // 找采样结果
    if (output.length > 0) {
      const snippet = output.split("\n").slice(-3).join("\n");
      if (snippet.length < 500) console.log(`      ${snippet}`);
    }
  } catch (e) {
    const stderr = e.stderr?.trim() || "";
    const stdout = e.stdout?.trim() || "";
    const snippet = (stderr || stdout).split("\n").slice(-8).join("\n");
    fail(snippet.substring(0, 500));
  }

  // ------------------------------------------------------------------
  // 汇总
  // ------------------------------------------------------------------
  console.log(`\n${"─".repeat(50)}`);
  console.log(`通过: ${passed} / ${total}`);
  if (failed > 0) {
    console.log(`失败: ${failed}`);
    console.log("请检查上方标记 FAIL 的步骤。");
  } else {
    console.log("全部通过。");
  }

  // 附加静态检查（不计入 pass/fail，仅作为提醒）
  console.log(`\n附加静态检查：`);

  // 检查 sampling.jsonl 是否有注释行
  try {
    const fixture = await readFile(path.join(ROOT, "fixtures/sampling.jsonl"), "utf8");
    const lines = fixture.split("\n").filter((l) => l.trim());
    const commentLine = lines.findIndex((l) => l.trim().startsWith("#"));
    if (commentLine >= 0) {
      console.log(`  ⚠ fixtures/sampling.jsonl 第 ${commentLine + 1} 行以 "#" 开头 — 这不是合法的 JSONL。如果 CLI 严格逐行 parse 会失败。`);
    } else {
      console.log("  ✓ fixtures/sampling.jsonl 无注释行");
    }
  } catch {}

  // 检查 NoteList 删除按钮逻辑
  try {
    const noteList = await readFile(path.join(ROOT, "src/components/NoteList.tsx"), "utf8");
    if (noteList.includes("disabled={deletingID !== null}")) {
      console.log("  ⚠ NoteList.tsx: 删除任一项时所有删除按钮都被禁用");
    }
  } catch {}

  // 检查 go.sum
  if (!(await fileExists("executas/mini-notes-summarizer/go.sum"))) {
    console.log("  ⚠ executas/mini-notes-summarizer/go.sum 缺失（虽无外部依赖，Go 社区惯例是提交它）");
  }

  // 检查重复 main.go
  try {
    const rootMain = await readFile(path.join(ROOT, "executas/mini-notes-summarizer/main.go"), "utf8");
    const cmdMain = await readFile(path.join(ROOT, "executas/mini-notes-summarizer/cmd/mini-notes-summarizer/main.go"), "utf8");
    if (rootMain === cmdMain) {
      console.log("  ⚠ executas/.../main.go 和 cmd/.../main.go 完全重复");
    }
  } catch {}
}

main().catch((e) => {
  console.error("脚本自身错误:", e);
  process.exit(1);
});
