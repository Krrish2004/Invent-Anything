import { spawnSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  readFile,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { createTestTempDirectory } from "../fixtures/temporaryDirectory.js";

const repo = fileURLToPath(new URL("../../", import.meta.url));

const fixture = async () => {
  const workspace = await createTestTempDirectory("ia-build-cache-");
  await symlink(
    join(repo, "node_modules"),
    join(workspace, "node_modules"),
    "junction",
  );

  await Promise.all(
    [
      ".nvmrc",
      "package.json",
      "package-lock.json",
      "tsconfig.build.json",
      "tsconfig.json",
      "scripts/run-typescript.mjs",
      "scripts/build-cached.mjs",
      "scripts/generate-package-metadata.mjs",
      "src/generatedPackageMetadata.ts",
      "skills/invent-anything/SKILL.md",
      ".claude-plugin/plugin.json",
      ".codex-plugin/plugin.json",
      ".cursor-plugin/plugin.json",
      "server.json",
    ].map(async (file) => {
      const target = join(workspace, file);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(join(repo, file), target);
    }),
  );

  const source = join(workspace, "src", "index.ts");
  const declarations = join(workspace, "scripts", "lifecycle.d.mts");
  await writeFile(
    source,
    'import type { Fixture } from "../scripts/lifecycle.mjs";',
  );
  await writeFile(declarations, 'export type Fixture = "old";');
  const npm = join(workspace, "fake-npm.mjs");
  await writeFile(
    npm,
    `import { mkdir, readFile, writeFile } from "node:fs/promises";
await mkdir("dist", { recursive: true });
await writeFile("dist/main.js", await readFile("src/index.ts"));
console.log("fixture compiled");
`,
  );

  const run = () => {
    const result = spawnSync(process.execPath, ["scripts/build-cached.mjs"], {
      cwd: workspace,
      env: { ...process.env, npm_execpath: npm },
      encoding: "utf8",
    });
    if (result.error) throw result.error;
    return result;
  };
  return { workspace, source, declarations, run };
};

it("reuses a repeat build and invalidates changed inputs or missing output", async () => {
  const { workspace, source, declarations, run } = await fixture();
  expect(run()).toMatchObject({
    status: 0,
    stdout: expect.stringContaining("fixture compiled"),
  });
  expect(run()).toMatchObject({
    status: 0,
    stdout: expect.stringContaining("cache hit"),
  });
  await writeFile(
    source,
    'import type { Fixture } from "../scripts/lifecycle.mjs";\nexport type Changed = Fixture;',
  );
  expect(run().stdout).toContain("fixture compiled");
  await writeFile(declarations, 'export type Fixture = "new";');
  expect(run()).toMatchObject({
    status: 0,
    stdout: expect.stringContaining("fixture compiled"),
  });
  await unlink(join(workspace, "dist", "main.js"));
  expect(run().stdout).toContain("fixture compiled");
});

it.each([".codex-plugin/plugin.json", "server.json"])(
  "checks %s metadata on a cache hit",
  async (file) => {
    const { workspace, run } = await fixture();
    expect(run().stdout).toContain("fixture compiled");
    expect(run().stdout).toContain("cache hit");

    const path = join(workspace, file);
    const manifest = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, JSON.stringify({ ...manifest, version: "0.0.0" }));

    const failure = run();
    expect(failure.status).toBe(1);
    expect(failure.stderr).toContain(`${file} version must match package.json`);
    expect(failure.stdout).not.toMatch(/cache hit|fixture compiled/u);
  },
);
