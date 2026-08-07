import { gunzipSync, inflateRawSync } from "node:zlib";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const expectedNames = new Set([
  "mini-notes-summarizer-darwin-arm64.tar.gz",
  "mini-notes-summarizer-darwin-x86_64.tar.gz",
  "mini-notes-summarizer-windows-x86_64.zip",
]);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function safeName(name) {
  assert(name && !name.startsWith("/") && !name.startsWith("\\"), `Unsafe path: ${name}`);
  assert(!name.split(/[\\/]/).includes(".."), `Unsafe path: ${name}`);
}

function readTarGz(buffer) {
  const tar = gunzipSync(buffer);
  const entries = new Map();
  for (let offset = 0; offset + 512 <= tar.length; ) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const name = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const mode = Number.parseInt(header.subarray(100, 108).toString("ascii").replace(/\0.*$/, "").trim(), 8);
    const size = Number.parseInt(header.subarray(124, 136).toString("ascii").replace(/\0.*$/, "").trim(), 8);
    safeName(name);
    const start = offset + 512;
    entries.set(name, { data: tar.subarray(start, start + size), mode });
    offset = start + Math.ceil(size / 512) * 512;
  }
  return entries;
}

function readZip(buffer) {
  const entries = new Map();
  let eocd = -1;
  for (let offset = buffer.length - 22; offset >= Math.max(0, buffer.length - 65_557); offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  assert(eocd >= 0, "ZIP end-of-central-directory record missing");
  const entryCount = buffer.readUInt16LE(eocd + 10);
  let centralOffset = buffer.readUInt32LE(eocd + 16);

  for (let index = 0; index < entryCount; index += 1) {
    assert(buffer.readUInt32LE(centralOffset) === 0x02014b50, "Invalid ZIP central directory");
    const method = buffer.readUInt16LE(centralOffset + 10);
    const compressedSize = buffer.readUInt32LE(centralOffset + 20);
    const nameLength = buffer.readUInt16LE(centralOffset + 28);
    const extraLength = buffer.readUInt16LE(centralOffset + 30);
    const commentLength = buffer.readUInt16LE(centralOffset + 32);
    const externalAttributes = buffer.readUInt32LE(centralOffset + 38);
    const localOffset = buffer.readUInt32LE(centralOffset + 42);
    const name = buffer
      .subarray(centralOffset + 46, centralOffset + 46 + nameLength)
      .toString("utf8");
    safeName(name);
    assert(buffer.readUInt32LE(localOffset) === 0x04034b50, `Invalid local header for ${name}`);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    const data = method === 0 ? compressed : method === 8 ? inflateRawSync(compressed) : null;
    assert(data !== null, `Unsupported ZIP compression method ${method}`);
    entries.set(name, { data, mode: (externalAttributes >>> 16) & 0xffff });
    centralOffset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function verify(filePath, expectedVersion) {
  const name = path.basename(filePath);
  assert(expectedNames.has(name), `Unexpected archive name: ${name}`);
  const buffer = await readFile(filePath);
  const entries = name.endsWith(".zip") ? readZip(buffer) : readTarGz(buffer);
  assert(entries.has("manifest.json"), `${name}: manifest.json missing at archive root`);

  const manifest = JSON.parse(entries.get("manifest.json").data.toString("utf8"));
  assert(manifest.name === "tool-dev-mini-notes-summarizer", `${name}: manifest name mismatch`);
  assert(manifest.version === expectedVersion, `${name}: manifest version ${manifest.version} does not match ${expectedVersion}`);
  const entrypoint = name.endsWith(".zip")
    ? manifest.runtime?.binary?.entrypoint?.["windows-x86_64"]
    : manifest.runtime?.binary?.entrypoint?.default;
  assert(typeof entrypoint === "string", `${name}: entrypoint missing`);
  assert(entries.has(entrypoint), `${name}: entrypoint ${entrypoint} missing`);
  if (name.endsWith(".tar.gz")) {
    assert((entries.get(entrypoint).mode & 0o111) !== 0, `${name}: entrypoint is not executable`);
  } else {
    assert(entrypoint.endsWith(".exe"), `${name}: Windows entrypoint is not .exe`);
  }
  assert(entries.size === 2, `${name}: expected exactly manifest and entrypoint, got ${entries.size}`);
  console.log(`Verified ${name}`);
}

const cliArgs = process.argv.slice(2);
let targetArg = "release";
let targetSeen = false;
let expectedVersion = "1.0.0";
let requireAll = false;
for (let index = 0; index < cliArgs.length; index += 1) {
  const arg = cliArgs[index];
  if (arg === "--require-all") {
    requireAll = true;
  } else if (arg === "--version") {
    expectedVersion = cliArgs[index + 1];
    assert(expectedVersion, "--version requires a value");
    index += 1;
  } else if (arg.startsWith("--")) {
    throw new Error(`Unknown option: ${arg}`);
  } else if (!targetSeen) {
    targetArg = arg;
    targetSeen = true;
  } else {
    throw new Error(`Unexpected positional argument: ${arg}`);
  }
}

const target = path.resolve(targetArg);
const statNames = await readdir(target);
const archives = statNames
  .filter((name) => name.endsWith(".zip") || name.endsWith(".tar.gz"))
  .map((name) => path.join(target, name));
assert(archives.length > 0, `No archives found in ${target}`);
for (const archive of archives) await verify(archive, expectedVersion);
if (requireAll) {
  assert(archives.length === 3, `Expected all three release archives, found ${archives.length}`);
  assert(
    archives.every((archive) => expectedNames.has(path.basename(archive))),
    "Release archive set is incomplete",
  );
}
