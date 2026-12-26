import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { inferRunner } from "../domain/invention/inventionRunnerInference.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { kernelMakefile } from "./InventionKernelScaffold.js";
import {
  KERNEL64_SCAFFOLD_FILES,
  KERNEL64_VARIANT,
} from "./InventionKernel64Scaffold.js";
import { readRunnerFacts } from "./InventionRunnerFacts.js";
import {
  packageNameOf,
  scaffoldInventionRunner,
} from "./InventionRunnerScaffold.js";

const detect = async (workspace: string) => {
  const facts = await readRunnerFacts(workspace, "op");
  if (!facts.ok) throw new Error("facts");
  return inferRunner(facts.value).test_runner?.command;
};

describe("scaffoldInventionRunner", () => {
  it("writes a package.json that detection reads as npm test", async () => {
    const workspace = await createTestTempDirectory("rea-scaffold-");
    expect(await detect(workspace)).toBeUndefined();
    const written = await scaffoldInventionRunner(workspace, "node", "op");
    expect(written.ok).toBe(true);
    const pkg = JSON.parse(
      await readFile(join(workspace, "package.json"), "utf8"),
    );
    expect(pkg).toMatchObject({
      private: true,
      type: "module",
      scripts: { test: "node --test" },
    });
    expect(await detect(workspace)).toEqual(["npm", "test", "--"]);
  });

  it("writes a pyproject.toml that detection reads as pytest", async () => {
    const workspace = await createTestTempDirectory("rea-scaffold-");
    const written = await scaffoldInventionRunner(workspace, "python", "op");
    expect(written.ok).toBe(true);
    const text = await readFile(join(workspace, "pyproject.toml"), "utf8");
    expect(text).toContain("[project]");
    expect(text).toContain('version = "0.0.0"');
    expect(text).toContain("[tool.pytest.ini_options]");
    expect(await detect(workspace)).toEqual(["python", "-m", "pytest"]);
  });

  it("never overwrites an existing file", async () => {
    const workspace = await createTestTempDirectory("rea-scaffold-");
    await writeFile(join(workspace, "package.json"), '{"name":"mine"}');
    const written = await scaffoldInventionRunner(workspace, "node", "op");
    expect(written.ok).toBe(true);
    expect(await readFile(join(workspace, "package.json"), "utf8")).toBe(
      '{"name":"mine"}',
    );
  });

  it("creates a missing workspace directory", async () => {
    const root = await createTestTempDirectory("rea-scaffold-");
    const workspace = join(root, "new dir");
    await mkdir(root, { recursive: true });
    const written = await scaffoldInventionRunner(workspace, "node", "op");
    expect(written.ok).toBe(true);
    expect(await detect(workspace)).toEqual(["npm", "test", "--"]);
  });

  it("makes the workspace name npm-safe", () => {
    expect(packageNameOf("/x/My Project_V2!")).toBe("my-project_v2");
    expect(packageNameOf("/x/.___")).toBe("workspace");
  });
});

describe("scaffoldInventionRunner of the kernel runners", () => {
  it("writes the nine files of the 64-bit scaffold and .rea-boot.mk", async () => {
    const workspace = await createTestTempDirectory("rea-scaffold-");
    const written = await scaffoldInventionRunner(workspace, "kernel64", "op");
    expect(written.ok).toBe(true);
    expect(await readFile(join(workspace, "Makefile"), "utf8")).toBe(
      kernelMakefile(KERNEL64_VARIANT),
    );
    for (const [path] of KERNEL64_SCAFFOLD_FILES) {
      const body = await readFile(join(workspace, path), "utf8");
      expect(body.length, path).toBeGreaterThan(0);
    }
    expect(await readFile(join(workspace, ".rea-boot.mk"), "utf8")).toContain(
      "REA_BOOT ?=",
    );
  });

  it("writes .rea-boot.mk with a REA_BOOT line that ends in invention-boot", async () => {
    const workspace = await createTestTempDirectory("rea-scaffold-");
    const written = await scaffoldInventionRunner(workspace, "kernel", "op");
    expect(written.ok).toBe(true);
    const harness = await readFile(join(workspace, ".rea-boot.mk"), "utf8");
    const line = harness
      .split("\n")
      .find((text) => text.startsWith("REA_BOOT ?="));
    expect(line).toBeDefined();
    // InventionBootHarnessFile.ts leaves REA_BOOT empty for a non-plain word.
    expect(line === "REA_BOOT ?=" || line?.endsWith("invention-boot")).toBe(
      true,
    );
  });

  it("keeps an existing Makefile and writes .rea-boot.mk again", async () => {
    const workspace = await createTestTempDirectory("rea-scaffold-");
    await writeFile(join(workspace, "Makefile"), "# mine\n");
    await writeFile(join(workspace, ".rea-boot.mk"), "REA_BOOT ?= old\n");
    const written = await scaffoldInventionRunner(workspace, "kernel", "op");
    expect(written.ok).toBe(true);
    expect(await readFile(join(workspace, "Makefile"), "utf8")).toBe(
      "# mine\n",
    );
    const harness = await readFile(join(workspace, ".rea-boot.mk"), "utf8");
    expect(harness).not.toContain("REA_BOOT ?= old");
    expect(harness).toContain("REA_BOOT ?=");
  });

  it("writes no .rea-boot.mk for node, python or c", async () => {
    for (const runner of ["node", "python", "c"] as const) {
      const workspace = await createTestTempDirectory("rea-scaffold-");
      const written = await scaffoldInventionRunner(workspace, runner, "op");
      expect(written.ok, runner).toBe(true);
      await expect(
        readFile(join(workspace, ".rea-boot.mk"), "utf8"),
      ).rejects.toThrow();
    }
  });
});
