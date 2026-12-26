import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { restoreInterruptedStage, stageFiles } from "./InventionFileStage.js";
import { confirmMutant } from "./InventionMutantConfirm.js";
import { runMutationCheck } from "./InventionMutationCheck.js";
import { runRedCheck } from "./InventionRedCheck.js";

const IMPL = [
  "export const add = (a, b) => a + b;",
  "export const big = (n) => n > 10;",
  "",
].join("\n");
const STRONG = [
  'import { add, big } from "./impl.mjs";',
  "const ok = add(2, 3) === 5 && add(5, 1) === 6 && big(11) && !big(10) && !big(3);",
  "process.exit(ok ? 0 : 1);",
  "",
].join("\n");
const WEAK = 'import "./impl.mjs";\nprocess.exit(0);\n';
const command = [process.execPath, "check.mjs"];
const options = { timeoutMs: 20_000, maxMutants: 10 };

const setup = async (script: string) => {
  const workspace = await createTestTempDirectory("rea-invention-");
  await writeFile(join(workspace, "impl.mjs"), IMPL);
  await writeFile(join(workspace, "check.mjs"), script);
  return workspace;
};
const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

describe("runMutationCheck", () => {
  it("kills every mutant with a strong test", async () => {
    const workspace = await setup(STRONG);
    const result = await runMutationCheck(
      workspace,
      ["impl.mjs"],
      command,
      options,
    );
    if (!result.ok) throw result.error;
    expect(result.value.mutants).toBeGreaterThan(0);
    expect(result.value.killed).toBe(result.value.mutants);
    expect(result.value.survivors).toEqual([]);
    expect(await readFile(join(workspace, "impl.mjs"), "utf8")).toBe(IMPL);
    expect(await exists(join(workspace, ".ia", "red-pending.json"))).toBe(
      false,
    );
  });

  it("reports survivors with file, line and operator for a weak test", async () => {
    const workspace = await setup(WEAK);
    const result = await runMutationCheck(
      workspace,
      ["impl.mjs"],
      command,
      options,
    );
    if (!result.ok) throw result.error;
    const { mutants, killed, survivors } = result.value;
    expect(mutants).toBeGreaterThan(0);
    expect(killed).toBe(0);
    expect(survivors).toHaveLength(mutants);
    expect(survivors[0]).toMatchObject({ file: "impl.mjs" });
    expect(survivors[0]?.line).toBeGreaterThan(0);
    expect(survivors[0]?.operator).not.toBe("");
    const lines = IMPL.split("\n");
    for (const survivor of survivors)
      expect(survivor.source).toBe(lines[survivor.line - 1]);
    expect(await readFile(join(workspace, "impl.mjs"), "utf8")).toBe(IMPL);
  });

  it("caps mutants and spreads them across files", async () => {
    const workspace = await setup(WEAK);
    await mkdir(join(workspace, "lib"));
    await writeFile(join(workspace, "lib", "two.mjs"), IMPL);
    const result = await runMutationCheck(
      workspace,
      ["impl.mjs", "lib/two.mjs"],
      command,
      { ...options, maxMutants: 4 },
    );
    if (!result.ok) throw result.error;
    expect(result.value.mutants).toBe(4);
    const files = new Set(result.value.survivors.map((s) => s.file));
    expect(files).toEqual(new Set(["impl.mjs", "lib/two.mjs"]));
  });

  it("restores the originals when the signal aborts", async () => {
    const workspace = await setup(WEAK);
    const controller = new AbortController();
    controller.abort();
    await runMutationCheck(workspace, ["impl.mjs"], command, {
      ...options,
      signal: controller.signal,
    });
    expect(await readFile(join(workspace, "impl.mjs"), "utf8")).toBe(IMPL);
    expect(await exists(join(workspace, ".ia", "red-pending.json"))).toBe(
      false,
    );
  });

  it("keeps another call's mutant across a ledger read and competing checks", async () => {
    const workspace = await setup(WEAK);
    const files = ["impl.mjs"];
    const staged = await stageFiles(workspace, files, "mine");
    if (!staged.ok) throw staged.error;
    await writeFile(join(workspace, "impl.mjs"), "MUTATED");
    expect(await restoreInterruptedStage(workspace)).toEqual({
      ok: true,
      value: 0,
    });
    const attempts = await Promise.all([
      runRedCheck(workspace, files, command, options.timeoutMs),
      runMutationCheck(workspace, files, command, options),
      confirmMutant(
        workspace,
        { file: "impl.mjs", line: 2, operator: ">" },
        command,
        options,
      ),
    ]);
    for (const attempt of attempts) {
      if (attempt.ok) throw new Error("Competing check started");
      expect(attempt.error.userMessage).toContain("under way");
    }
    expect(await readFile(join(workspace, "impl.mjs"), "utf8")).toBe("MUTATED");
    const restored = await restoreInterruptedStage(workspace, "mine");
    if (!restored.ok) throw restored.error;
    expect(restored.value).toBe(1);
    expect(await readFile(join(workspace, "impl.mjs"), "utf8")).toBe(IMPL);
  });
});

describe("confirmMutant", () => {
  const ref = { file: "impl.mjs", line: 2, operator: "" };
  const firstOperator = async (workspace: string) => {
    const weak = await runMutationCheck(
      workspace,
      ["impl.mjs"],
      command,
      options,
    );
    if (!weak.ok) throw weak.error;
    const picked = weak.value.survivors.find((s) => s.line === ref.line);
    return {
      file: "impl.mjs",
      line: ref.line,
      operator: picked?.operator ?? "",
    };
  };

  it("reports a survivor under a weak test and restores the file", async () => {
    const workspace = await setup(WEAK);
    const mutant = await firstOperator(workspace);
    const result = await confirmMutant(workspace, mutant, command, options);
    if (!result.ok) throw result.error;
    expect(result.value.survived).toBe(true);
    expect(await readFile(join(workspace, "impl.mjs"), "utf8")).toBe(IMPL);
  });

  it("kills the mutant under a strong test, applied in place, and restores the file", async () => {
    const workspace = await setup(WEAK);
    const mutant = await firstOperator(workspace);
    await writeFile(join(workspace, "check.mjs"), STRONG);
    const result = await confirmMutant(workspace, mutant, command, options);
    if (!result.ok) throw result.error;
    expect(result.value.survived).toBe(false);
    expect(await readFile(join(workspace, "impl.mjs"), "utf8")).toBe(IMPL);
  });

  it("restores the file when the test command cannot start", async () => {
    const workspace = await setup(WEAK);
    const mutant = await firstOperator(workspace);
    const result = await confirmMutant(
      workspace,
      mutant,
      ["/no/such/binary"],
      options,
    );
    expect(result.ok && result.value.survived).toBe(false);
    expect(await readFile(join(workspace, "impl.mjs"), "utf8")).toBe(IMPL);
  });

  it("restores the file when aborted and refuses unknown mutants", async () => {
    const workspace = await setup(WEAK);
    const mutant = await firstOperator(workspace);
    const controller = new AbortController();
    controller.abort();
    const aborted = await confirmMutant(workspace, mutant, command, {
      ...options,
      signal: controller.signal,
    });
    expect(aborted.ok).toBe(false);
    expect(await readFile(join(workspace, "impl.mjs"), "utf8")).toBe(IMPL);
    const unknown = await confirmMutant(
      workspace,
      { ...mutant, line: 99 },
      command,
      options,
    );
    expect(unknown.ok).toBe(false);
    const outside = await confirmMutant(
      workspace,
      { ...mutant, file: "../x" },
      command,
      options,
    );
    expect(outside.ok).toBe(false);
  });
});

describe("runMutationCheck with a hanging test", () => {
  it("counts a mutant whose test run times out as killed", async () => {
    const workspace = await setup(
      "setInterval(() => {}, 1000);\n", // never exits: only the time limit stops it
    );
    const result = await runMutationCheck(workspace, ["impl.mjs"], command, {
      timeoutMs: 300,
      maxMutants: 2,
    });
    if (!result.ok) throw result.error;
    expect(result.value.mutants).toBe(2);
    expect(result.value.killed).toBe(2);
    expect(result.value.survivors).toEqual([]);
  });
});
