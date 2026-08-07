import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import process from "node:process";

const toolID = "tool-dev-mini-notes-summarizer";
const expectedVersion =
  process.env.MINI_NOTES_EXPECTED_VERSION || process.env.RELEASE_VERSION || "1.0.0";
const executable = process.env.MINI_NOTES_EXECUTABLE;
const command = executable || "go";
const args = executable
  ? []
  : ["-C", "executas/mini-notes-summarizer", "run", "."];

const child = spawn(command, args, {
  cwd: process.cwd(),
  env: process.env,
  stdio: ["pipe", "pipe", "pipe"],
  windowsHide: true,
});

let stderr = "";
child.stderr.setEncoding("utf8");
child.stderr.on("data", (chunk) => {
  stderr += chunk;
});

const frames = [];
const waiters = [];
const output = createInterface({ input: child.stdout });
output.on("line", (line) => {
  let frame;
  try {
    frame = JSON.parse(line);
  } catch (error) {
    fail(new Error(`stdout contained non-JSON data: ${line}\n${error.message}`));
    return;
  }
  const waiter = waiters.shift();
  if (waiter) {
    waiter.resolve(frame);
  } else {
    frames.push(frame);
  }
});

let fatalError;
function fail(error) {
  fatalError ??= error;
  for (const waiter of waiters.splice(0)) {
    waiter.reject(error);
  }
  child.kill();
}

child.on("error", fail);

function send(frame) {
  child.stdin.write(`${JSON.stringify(frame)}\n`);
}

function nextFrame(timeoutMs = 10_000) {
  if (fatalError) {
    return Promise.reject(fatalError);
  }
  if (frames.length > 0) {
    return Promise.resolve(frames.shift());
  }
  return new Promise((resolve, reject) => {
    const waiter = { resolve, reject };
    waiters.push(waiter);
    const timeout = setTimeout(() => {
      const index = waiters.indexOf(waiter);
      if (index >= 0) waiters.splice(index, 1);
      reject(new Error(`Timed out waiting for JSON-RPC frame. stderr:\n${stderr}`));
    }, timeoutMs);
    waiter.resolve = (value) => {
      clearTimeout(timeout);
      resolve(value);
    };
    waiter.reject = (error) => {
      clearTimeout(timeout);
      reject(error);
    };
  });
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2.0", capabilities: { sampling: {} } },
  });
  const initialized = await nextFrame(30_000);
  assert(initialized.id === 1, "initialize response id mismatch");
  assert(initialized.result?.protocolVersion === "2.0", "v2 was not negotiated");
  assert(
    initialized.result?.client_capabilities?.sampling !== undefined,
    "sampling capability was not declared",
  );

  send({ jsonrpc: "2.0", id: 2, method: "describe" });
  const described = await nextFrame();
  assert(described.result?.name === toolID, "describe name mismatch");
  assert(described.result?.version === expectedVersion, "describe version mismatch");
  assert(described.result?.host_capabilities?.includes("llm.sample"), "llm.sample missing");
  assert(described.result?.tools?.[0]?.name === "summarize", "summarize tool missing");
  assert(Array.isArray(described.result?.tools?.[0]?.parameters), "parameters[] missing");

  const notes = ["Follow up with the customer", "Fix the login bug"];
  send({
    jsonrpc: "2.0",
    id: 3,
    method: "invoke",
    params: {
      tool: "summarize",
      arguments: { notes },
      invoke_id: "smoke-invoke-3",
    },
  });
  const reverse = await nextFrame();
  assert(reverse.method === "sampling/createMessage", "Tool did not issue sampling/createMessage");
  assert(reverse.params?.metadata?.invoke_id === "smoke-invoke-3", "invoke_id metadata missing");
  const prompt = reverse.params?.messages?.[0]?.content?.text;
  assert(typeof prompt === "string", "sampling prompt missing");
  for (const note of notes) {
    assert(prompt.includes(note), `sampling prompt omitted note: ${note}`);
  }

  const fixtureSummary = "Follow up with the customer and resolve the login issue.";
  send({
    jsonrpc: "2.0",
    id: reverse.id,
    result: {
      content: { type: "text", text: fixtureSummary },
      model: "protocol-smoke-mock",
      stopReason: "endTurn",
      usage: { inputTokens: 42, outputTokens: 12 },
    },
  });
  const invoked = await nextFrame();
  assert(invoked.id === 3, "invoke response id mismatch");
  assert(invoked.result?.data?.summary === fixtureSummary, "summary was not sampling text");

  send({ jsonrpc: "2.0", id: 4, method: "health" });
  const health = await nextFrame();
  assert(health.result?.status === "healthy", "health check failed");
  assert(health.result?.pending === 0, "pending reverse RPC leaked");

  send({ jsonrpc: "2.0", id: 5, method: "shutdown" });
  const shutdown = await nextFrame();
  assert(shutdown.result?.ok === true, "shutdown failed");
  child.stdin.end();

  const exitCode = await new Promise((resolve) => child.once("exit", resolve));
  assert(exitCode === 0, `Executa exited with ${exitCode}. stderr:\n${stderr}`);
  console.log("Protocol smoke passed: initialize -> describe -> invoke -> sampling/createMessage -> summary.");
}

try {
  await main();
} catch (error) {
  fail(error);
  console.error(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
}
