import { spawnSync } from "node:child_process";
import { copyFile, mkdir, symlink, writeFile } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { researchServer } from "../../../src/invention/ResearchRuntime.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

it("prefers explicit commands, then bundled research, then managed and PATH installs", async () => {
  const release = await createTestTempDirectory("ia-research-");
  const root = join(release, "ia");
  const packageUrl = pathToFileURL(root + sep);
  const legacy = join(release, "rea", "scripts", "rea.mjs");
  await mkdir(root);
  await mkdir(dirname(legacy), { recursive: true });
  await writeFile(legacy, "");
  expect(researchServer(undefined, packageUrl)).toEqual({
    command: "rea",
    args: ["mcp"],
  });
  await writeFile(join(release, ".ia-release"), "");
  expect(researchServer(undefined, packageUrl)).toEqual({
    command: process.execPath,
    args: [legacy, "mcp"],
  });
  const bundled = join(root, "research", "scripts", "rea.mjs");
  await mkdir(dirname(bundled), { recursive: true });
  await writeFile(join(root, "research", "package.json"), "{}");
  // A missing file in a bundle should surface the failure even with a paired install.
  expect(researchServer(undefined, packageUrl)).toEqual({
    command: process.execPath,
    args: [bundled, "mcp"],
  });
  await writeFile(bundled, "");
  expect(researchServer(["other", "arg 1"], packageUrl)).toEqual({
    command: "other",
    args: ["arg 1"],
  });
});

it("hands research the original process, arguments and streams from another directory", async () => {
  const cwd = await createTestTempDirectory("ia-research-");
  const root = join(cwd, "installation #1");
  for (const path of ["scripts/ia.mjs", "dist/invention/ResearchRuntime.js"]) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await copyFile(path, join(root, path));
  }
  await writeFile(join(root, "package.json"), '{"type":"module"}');
  await writeFile(join(root, "dist/main.js"), 'throw Error("IA started")');
  const dispatcher = join(root, "scripts/ia.mjs");
  const binary = process.platform === "win32" ? dispatcher : join(cwd, "ia");
  if (binary !== dispatcher) await symlink(dispatcher, binary);
  const missing = spawnSync(process.execPath, [binary, "research", "mcp"], {
    cwd,
    encoding: "utf8",
    timeout: 10000,
  });
  expect(missing.status).toBe(1);
  expect(missing.stderr).toContain("research launcher is missing");
  const runtime = join(root, "research/scripts/rea.mjs");
  await mkdir(dirname(runtime), { recursive: true });
  await writeFile(
    runtime,
    `
    import { readFileSync } from "node:fs";
    console.log(JSON.stringify([process.pid, process.cwd(), ...process.argv.slice(1)]));
    process.stderr.write(readFileSync(0));
    process.exitCode = 23;
  `,
  );
  const args = ["mcp", "--", "file name", "", "$flag"];
  const result = spawnSync(process.execPath, [binary, "research", ...args], {
    cwd,
    encoding: "utf8",
    input: "received",
    timeout: 10000,
  });
  expect(result.status).toBe(23);
  expect(result.stderr).toBe("received");
  expect(JSON.parse(result.stdout)).toEqual([
    result.pid,
    cwd,
    runtime,
    ...args,
  ]);
});
