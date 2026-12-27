#!/usr/bin/env node

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import writeFileAtomic from "write-file-atomic";

const root = fileURLToPath(new URL("../", import.meta.url));
const metadata = join(root, ".cache", "ia-build.json");

async function* files(path, prefix) {
  const entries = await readdir(path, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const child = join(path, entry.name);
    const key = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) yield* files(child, key);
    else if (entry.isFile()) yield [child, key];
    else
      throw new Error(
        `Cannot cache a tree containing a non-regular path: ${key}`,
      );
  }
}

async function addFile(hash, path, key) {
  const { size } = await stat(path);
  hash.update(JSON.stringify([key, size]));
  for await (const bytes of createReadStream(path)) hash.update(bytes);
}

async function inputDigest() {
  const hash = createHash("sha256");
  hash.update(
    JSON.stringify([process.version, process.platform, process.arch]),
  );
  for (const path of [
    ".nvmrc",
    "package.json",
    "package-lock.json",
    "tsconfig.build.json",
    "tsconfig.json",
  ])
    await addFile(hash, join(root, path), path);
  for await (const [path, key] of files(join(root, "src"), "src")) {
    await addFile(hash, path, key);
  }
  // TypeScript resolves the CLI's lifecycle declarations outside src/.
  for await (const [path, key] of files(join(root, "scripts"), "scripts")) {
    if (/\.(?:[cm]?[jt]s|json)$/u.test(key)) await addFile(hash, path, key);
  }
  return hash.digest("hex");
}

async function outputDigest() {
  const hash = createHash("sha256");
  try {
    await stat(join(root, "dist", "main.js"));
    for await (const [path, key] of files(join(root, "dist"), "dist")) {
      await addFile(hash, path, key);
    }
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  return hash.digest("hex");
}

async function cachedBuild() {
  try {
    return JSON.parse(await readFile(metadata, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
}

execFileSync(
  process.execPath,
  [join(root, "scripts", "generate-package-metadata.mjs"), "--check"],
  { cwd: root, stdio: "inherit" },
);
const before = await inputDigest();
const cached = await cachedBuild();
if (
  cached?.inputs === before &&
  cached.outputs === (await outputDigest()) &&
  cached.outputs !== null
) {
  console.log("IA build cache hit. Inputs and compiled files match.");
} else {
  const npm = process.env.npm_execpath;
  assert.ok(npm, "Run this script through npm run build:cached");
  execFileSync(process.execPath, [npm, "run", "build"], {
    cwd: root,
    stdio: "inherit",
  });
  const after = await inputDigest();
  const outputs = await outputDigest();
  if (before === after && outputs !== null) {
    await mkdir(join(root, ".cache"), { recursive: true });
    await writeFileAtomic(
      metadata,
      `${JSON.stringify({ inputs: before, outputs })}\n`,
    );
  } else {
    throw new Error(
      "Compilation inputs changed or compiled output is missing. Retry the build.",
    );
  }
}
