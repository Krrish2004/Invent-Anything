import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { inferRunner } from "../domain/invention/inventionRunnerInference.js";
import { inventInputSchema } from "../domain/invention/inventionInventRequests.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { RUNNER_FILES } from "../domain/invention/inventionRunnerFiles.js";
import { C_SCAFFOLD_FILES } from "./InventionCScaffold.js";
import { readRunnerFacts } from "./InventionRunnerFacts.js";
import { scaffoldInventionRunner } from "./InventionRunnerScaffold.js";

describe("runner c", () => {
  it("lists every scaffolded C file among the runner files the unowned check leaves out", () => {
    for (const [path] of C_SCAFFOLD_FILES)
      expect(RUNNER_FILES.has(path)).toBe(true);
  });

  it("is accepted by the invent request", () => {
    const parsed = inventInputSchema.parse({
      workspace: "/w",
      name: "n",
      goal: "g",
      runner: "c",
    });
    expect(parsed.runner).toBe("c");
  });

  it("infers make test from a Makefile, after the other markers", () => {
    expect(inferRunner({ files: ["Makefile"] }).test_runner?.command).toEqual([
      "make",
      "test",
    ]);
    expect(
      inferRunner({ files: ["Makefile", "go.mod"] }).test_runner?.command,
    ).toEqual(["go", "test"]);
  });

  it("scaffolds Makefile, check.h and .gitignore, and detection reads make test", async () => {
    const workspace = await createTestTempDirectory("rea-scaffold-c-");
    const written = await scaffoldInventionRunner(workspace, "c", "op");
    expect(written.ok).toBe(true);
    const makefile = await readFile(join(workspace, "Makefile"), "utf8");
    expect(makefile).toContain("-std=c11 -Wall -Wextra -Werror -Isrc -Itests");
    expect(makefile).toContain(
      "TESTS ?= $(if $(GOALS),$(GOALS),$(wildcard tests/test_*.c))",
    );
    expect(makefile).toContain("ar rcs $$run/libsrc.a");
    expect(makefile).toContain("\ntest:\n");
    const check = await readFile(join(workspace, "tests/check.h"), "utf8");
    expect(check).toContain("#define CHECK(cond)");
    expect(check).toContain("CHECK(%s) failed");
    expect(await readFile(join(workspace, ".gitignore"), "utf8")).toBe(
      "build/\n",
    );
    const facts = await readRunnerFacts(workspace, "op");
    if (!facts.ok) throw new Error("facts");
    expect(inferRunner(facts.value).test_runner?.command).toEqual([
      "make",
      "test",
    ]);
  });
});
