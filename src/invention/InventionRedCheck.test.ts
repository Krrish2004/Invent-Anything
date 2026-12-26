import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import {
  restoreInterruptedRedCheck,
  runRedCheck,
} from "./InventionRedCheck.js";

const ORIGINAL = Buffer.from("export const answer = 42;\r\né\u0000\n");
const IGNORES = "process.exit(0);\n";
const IMPORTS = [
  'const m = await import("./impl.mjs");',
  "process.exit(m.answer === 42 ? 0 : 1);",
  "",
].join("\n");

const setup = async (script: string) => {
  const workspace = await createTestTempDirectory("rea-invention-");
  await writeFile(join(workspace, "impl.mjs"), ORIGINAL);
  await writeFile(join(workspace, "check.mjs"), script);
  return workspace;
};
const intact = async (workspace: string): Promise<boolean> =>
  ORIGINAL.equals(await readFile(join(workspace, "impl.mjs")));
const command = [process.execPath, "check.mjs"];
const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );
const redEntries = async (workspace: string): Promise<string[]> =>
  (await exists(join(workspace, ".ia", "red")))
    ? readdir(join(workspace, ".ia", "red"))
    : [];

describe("runRedCheck", () => {
  it("fails a test that imports the file and restores the original bytes", async () => {
    const workspace = await setup(IMPORTS);
    const result = await runRedCheck(workspace, ["impl.mjs"], command, 20_000);
    if (!result.ok) throw result.error;
    expect(result.value.exit_code).not.toBe(0);
    expect(await intact(workspace)).toBe(true);
    expect(await redEntries(workspace)).toEqual([]);
    expect(await exists(join(workspace, ".ia", "red-pending.json"))).toBe(
      false,
    );
  });

  it("passes a test that ignores the file, which is not red", async () => {
    const workspace = await setup(IGNORES);
    const result = await runRedCheck(workspace, ["impl.mjs"], command, 20_000);
    if (!result.ok) throw result.error;
    expect(result.value.exit_code).toBe(0);
    expect(await intact(workspace)).toBe(true);
  });

  it("stubs the file with empty content while the command runs", async () => {
    const script =
      'import{statSync}from"node:fs";process.exit(statSync("impl.mjs").size===0?7:1);\n';
    const workspace = await setup(script);
    const result = await runRedCheck(workspace, ["impl.mjs"], command, 20_000);
    if (!result.ok) throw result.error;
    expect(result.value.exit_code).toBe(7);
  });

  it("restores the file when the command cannot start", async () => {
    const workspace = await setup(IGNORES);
    const result = await runRedCheck(workspace, ["impl.mjs"], [], 20_000);
    expect(result.ok).toBe(false);
    expect(await intact(workspace)).toBe(true);
    expect(await redEntries(workspace)).toEqual([]);
  });

  it("restores the file when the command times out", async () => {
    const workspace = await setup("setInterval(() => {}, 1000);\n");
    const result = await runRedCheck(workspace, ["impl.mjs"], command, 300);
    if (!result.ok) throw result.error;
    expect(result.value.timed_out).toBe(true);
    expect(await intact(workspace)).toBe(true);
  });

  it("refuses a missing file and a path outside the workspace untouched", async () => {
    const workspace = await setup(IGNORES);
    for (const file of ["missing.mjs", "../outside.mjs"]) {
      const result = await runRedCheck(workspace, [file], command, 20_000);
      expect(result.ok).toBe(false);
    }
    expect(await intact(workspace)).toBe(true);
    expect(await redEntries(workspace)).toEqual([]);
  });

  it("recovers an interrupted check before starting a new one", async () => {
    const workspace = await setup(IMPORTS);
    await plantInterrupted(workspace);
    const result = await runRedCheck(workspace, ["impl.mjs"], command, 20_000);
    if (!result.ok) throw result.error;
    expect(await intact(workspace)).toBe(true);
  });
});

const plantInterrupted = async (workspace: string) => {
  const backup = ".ia/red/abc/0";
  await mkdir(join(workspace, ".ia", "red", "abc"), { recursive: true });
  await writeFile(join(workspace, backup), ORIGINAL);
  await writeFile(join(workspace, "impl.mjs"), "");
  await writeFile(
    join(workspace, ".ia", "red-pending.json"),
    JSON.stringify([{ file: "impl.mjs", backup }]),
  );
};

describe("restoreInterruptedRedCheck", () => {
  it("restores stubbed files from a planted marker and clears .ia/red", async () => {
    const workspace = await setup(IGNORES);
    await plantInterrupted(workspace);
    const result = await restoreInterruptedRedCheck(workspace);
    if (!result.ok) throw result.error;
    expect(result.value).toBe(1);
    expect(await intact(workspace)).toBe(true);
    expect(await redEntries(workspace)).toEqual([]);
    expect(await exists(join(workspace, ".ia", "red"))).toBe(false);
    expect(await exists(join(workspace, ".ia", "red-pending.json"))).toBe(
      false,
    );
  });

  it("restores nothing when there is no marker", async () => {
    const workspace = await setup(IGNORES);
    const result = await restoreInterruptedRedCheck(workspace);
    expect(result).toEqual({ ok: true, value: 0 });
    expect(await intact(workspace)).toBe(true);
  });

  it("refuses a corrupt marker and keeps it", async () => {
    const workspace = await setup(IGNORES);
    await mkdir(join(workspace, ".ia"), { recursive: true });
    await writeFile(join(workspace, ".ia", "red-pending.json"), "{not json");
    const result = await restoreInterruptedRedCheck(workspace);
    expect(result.ok).toBe(false);
    expect(await exists(join(workspace, ".ia", "red-pending.json"))).toBe(true);
  });

  it("refuses a marker that points outside the workspace", async () => {
    const workspace = await setup(IGNORES);
    await mkdir(join(workspace, ".ia"), { recursive: true });
    await writeFile(
      join(workspace, ".ia", "red-pending.json"),
      JSON.stringify([{ file: "../evil", backup: "check.mjs" }]),
    );
    const result = await restoreInterruptedRedCheck(workspace);
    expect(result.ok).toBe(false);
    expect(await readFile(join(workspace, "check.mjs"), "utf8")).toBe(IGNORES);
  });
});
