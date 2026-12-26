import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { RUNNER_FILES } from "../domain/invention/inventionRunnerFiles.js";
import {
  BOOT_HARNESS_FILE,
  bootHarnessCommand,
  bootHarnessFileText,
  writeBootHarnessFile,
} from "./InventionBootHarnessFile.js";
import { planSandbox } from "./InventionSandboxPlan.js";

const HEADER_LINES = [
  "# Written by ia invent on this machine, and written again by it. Do not edit: pass REA_BOOT=... to make.",
  "# REA_BOOT is the command of the boot harness; make boot needs it for frame files and for DEBUG=1.",
];

describe("bootHarnessCommand", () => {
  it("registers the harness include as a workspace runner file", () => {
    expect(RUNNER_FILES.has(BOOT_HARNESS_FILE)).toBe(true);
  });

  it("runs the ia CLI's invention-boot with this node", () => {
    const command = bootHarnessCommand();
    expect(command).toHaveLength(3);
    expect(command[0]).toBe(process.execPath);
    expect(isAbsolute(command[1]!)).toBe(true);
    expect(command[1]).toMatch(/scripts\/ia\.mjs$/u);
    expect(existsSync(command[1]!)).toBe(true);
    expect(command[2]).toBe("invention-boot");
  });
});

describe("bootHarnessFileText", () => {
  it("sets REA_BOOT to the words joined by single spaces, under two comment lines", () => {
    const command = [
      "/usr/bin/node",
      "/opt/ia/scripts/ia.mjs",
      "invention-boot",
    ];
    expect(bootHarnessFileText(command).split("\n")).toEqual([
      ...HEADER_LINES,
      "REA_BOOT ?= /usr/bin/node /opt/ia/scripts/ia.mjs invention-boot",
      "",
    ]);
  });

  it("takes every character of a plain path as it is", () => {
    const node = "/home/a.b/c_d-e+f@g/x=y,z:1/100%/node";
    expect(bootHarnessFileText([node]).split("\n")[2]).toBe(
      `REA_BOOT ?= ${node}`,
    );
  });

  it("gives an empty REA_BOOT for no command at all", () => {
    expect(bootHarnessFileText([]).split("\n")).toEqual([
      ...HEADER_LINES,
      "REA_BOOT ?=",
      "",
    ]);
  });

  it("leaves REA_BOOT empty and names the word that make or the shell would read", () => {
    for (const word of [
      "/opt/my tools/node",
      '/opt/"quoted"/node',
      "/opt/it's/node",
      "/opt/$HOME/node",
      "/opt/a#b/node",
      "/opt/back\\slash/node",
      "/opt/two\nlines/node",
      "/opt/zoë/node",
      "",
    ]) {
      const lines = bootHarnessFileText(["/bin/node", word]).split("\n");
      const note = lines[2] ?? "";
      expect(lines.slice(0, 2), word).toEqual(HEADER_LINES);
      expect(note.startsWith("# REA_BOOT is left empty: "), word).toBe(true);
      expect(note, word).toContain(`the word ${JSON.stringify(word)} of`);
      expect(lines.slice(3), word).toEqual(["REA_BOOT ?=", ""]);
    }
  });

  it("names the first word that is not plain", () => {
    const text = bootHarnessFileText(["/a b/node", "/c d/ia.mjs"]);
    expect(text).toContain('the word "/a b/node" of the harness command');
    expect(text).not.toContain("/c d/ia.mjs");
  });
});

describe("writeBootHarnessFile", () => {
  it("writes the file at the workspace root and replaces an older one", async () => {
    const workspace = await createTestTempDirectory("rea-boot-harness-");
    const path = join(workspace, BOOT_HARNESS_FILE);
    const wanted = bootHarnessFileText(bootHarnessCommand());
    const first = await writeBootHarnessFile(workspace, "op");
    expect(first).toEqual({ ok: true, value: null });
    expect(BOOT_HARNESS_FILE).toBe(".rea-boot.mk");
    expect(await readFile(path, "utf8")).toBe(wanted);
    await writeFile(path, "REA_BOOT ?= /old/node /old/ia.mjs\n");
    expect((await writeBootHarnessFile(workspace, "op")).ok).toBe(true);
    expect(await readFile(path, "utf8")).toBe(wanted);
    expect(await readdir(workspace)).toEqual([BOOT_HARNESS_FILE]);
  });

  it("gives an input error when the workspace path is a file, and leaves that file alone", async () => {
    const root = await createTestTempDirectory("rea-boot-harness-");
    const blocker = join(root, "blocker");
    await writeFile(blocker, "x");
    const written = await writeBootHarnessFile(blocker, "op");
    if (written.ok) throw new Error("expected a refusal");
    expect(written.error).toBeInstanceOf(AnalysisInputError);
    expect(written.error.userMessage).toBe(
      `Cannot write .rea-boot.mk in workspace ${blocker}.`,
    );
    expect(await readFile(blocker, "utf8")).toBe("x");
  });

  it("gives an input error for a workspace folder that does not exist, and makes none", async () => {
    const root = await createTestTempDirectory("rea-boot-harness-");
    const missing = join(root, "missing");
    const written = await writeBootHarnessFile(missing, "op");
    expect(!written.ok && written.error).toBeInstanceOf(AnalysisInputError);
    expect(existsSync(missing)).toBe(false);
  });

  it("lands in a sandbox copy of a folder that is no git repository, where .ia/ is left out", async () => {
    const workspace = await createTestTempDirectory("rea-boot-harness-");
    await mkdir(join(workspace, ".ia"));
    await writeFile(join(workspace, ".ia", "config.json"), "{}\n");
    expect((await writeBootHarnessFile(workspace, "op")).ok).toBe(true);
    const plan = await planSandbox(workspace);
    expect(plan.files).toContain(BOOT_HARNESS_FILE);
    expect(plan.files).not.toContain(".ia/config.json");
  });
});
