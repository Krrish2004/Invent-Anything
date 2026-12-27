#!/usr/bin/env node

import { stat, readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const pending = [
  "README.md",
  "docs/README.md",
  "docs/installation.md",
  "docs/architecture",
  "docs/development",
  "docs/guides/invention",
  "docs/specs/invention",
].map((path) => join(root, path));
let pages = 0;
let links = 0;
const failures = [];
for (const path of pending) {
  if ((await stat(path)).isDirectory()) {
    pending.push(...(await readdir(path)).map((name) => join(path, name)));
    continue;
  }
  if (!path.endsWith(".md")) continue;
  pages++;
  const text = (await readFile(path, "utf8")).replace(
    /^ *```.*\n[\s\S]*?^ *``` *$/gmu,
    "",
  );
  for (const [, destination] of text.matchAll(/\]\(([^\s)]+)\)/gu)) {
    if (/^(?:[a-z][a-z\d+.-]*:|#)/iu.test(destination)) continue;
    const target = resolve(
      dirname(path),
      decodeURIComponent(destination.split("#", 1)[0]),
    );
    links++;
    try {
      await stat(target);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      failures.push(`${relative(root, path)}: missing ${destination}`);
    }
  }
}
console.log(
  `Checked ${links} relative links across ${pages} documentation pages.`,
);
if (failures.length) {
  for (const failure of failures) console.error(failure);
  process.exitCode = 1;
}
