import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import { PACKAGE_METADATA } from "../../src/generatedPackageMetadata.js";

const readText = (path: string) =>
  readFile(new URL(`../../${path}`, import.meta.url), "utf8");
const readJson = async (path: string) => JSON.parse(await readText(path));

describe("IA release identity", () => {
  it("matches the package, lockfile, bundled skill and plugin manifests", async () => {
    const [pkg, lock, skill, node, ...descriptors] = await Promise.all([
      readJson("package.json"),
      readJson("package-lock.json"),
      readText("skills/invent-anything/SKILL.md"),
      readText(".nvmrc"),
      ...[
        "server.json",
        ".claude-plugin/plugin.json",
        ".codex-plugin/plugin.json",
        ".cursor-plugin/plugin.json",
      ].map(readJson),
    ]);

    expect(PACKAGE_METADATA.name).toEqual(pkg.name);
    expect(PACKAGE_METADATA.version).toEqual(pkg.version);
    expect(PACKAGE_METADATA.skillVersion).toEqual(pkg.version);
    expect(PACKAGE_METADATA.pinnedNodeVersion).toEqual(node.trim());
    expect(skill).toContain(`  version: "${pkg.version}"`);
    expect(lock.version).toEqual(pkg.version);
    expect(lock.packages[""].version).toEqual(pkg.version);
    for (const descriptor of descriptors)
      expect(descriptor.version).toEqual(pkg.version);
  });
});
