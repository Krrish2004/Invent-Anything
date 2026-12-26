import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { confirmMutant } from "./InventionMutantConfirm.js";
import { runMutationCheck } from "./InventionMutationCheck.js";

// lim(1) is unchanged by a mutated 100 (it survives); a mutated 5 changes it (killed).
const IMPL = "export const lim = (n) => Math.min(n, 100) + Math.max(n, 5);\n";
const CHECK = [
  'import { lim } from "./impl.mjs";',
  "process.exit(lim(1) === 6 ? 0 : 1);",
  "",
].join("\n");
const command = [process.execPath, "check.mjs"];
const options = { timeoutMs: 20_000, maxMutants: 10 };

const setup = async () => {
  const workspace = await createTestTempDirectory("rea-invention-");
  await writeFile(join(workspace, "impl.mjs"), IMPL);
  await writeFile(join(workspace, "check.mjs"), CHECK);
  return workspace;
};
const site = (column: number) => ({
  file: "impl.mjs",
  line: 1,
  operator: "n->n+1",
  column,
});

describe("exact survivors", () => {
  it("recovers a previous stage before selecting the site and owns the new one during the test", async () => {
    const workspace = await setup();
    const marker = join(workspace, ".ia", "red-pending.json");
    const file = "impl.mjs";
    const backup = ".ia/red/interrupted/0";
    await mkdir(join(workspace, ".ia/red/interrupted"), { recursive: true });
    await writeFile(join(workspace, backup), IMPL);
    await writeFile(join(workspace, file), "");
    await writeFile(marker, JSON.stringify([{ file, backup }]));
    const script = [
      "const fs = require('node:fs');",
      "const stage = JSON.parse(fs.readFileSync('.ia/red-pending.json'));",
      "const original = fs.readFileSync(stage.entries[0].backup, 'utf8');",
      "if (!stage.owner || original === fs.readFileSync('impl.mjs', 'utf8')) process.exit(1);",
    ].join("\n");
    const result = await confirmMutant(
      workspace,
      site(IMPL.indexOf("100") + 1),
      [process.execPath, "-e", script],
      options,
    );
    expect(result).toEqual({ ok: true, value: { survived: true } });
    expect(await readFile(join(workspace, file), "utf8")).toBe(IMPL);
    await expect(stat(marker)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("records which of two sites on a line survived", async () => {
    const workspace = await setup();
    const run = await runMutationCheck(
      workspace,
      ["impl.mjs"],
      command,
      options,
    );
    if (!run.ok) throw run.error;
    const sites = run.value.survivors.filter((s) => s.operator === "n->n+1");
    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({
      column: IMPL.indexOf("100") + 1,
      original: "100",
      replacement: "100 + 1",
    });
  });

  it("re-applies only the recorded column", async () => {
    const workspace = await setup();
    const survives = await confirmMutant(
      workspace,
      site(IMPL.indexOf("100") + 1),
      command,
      options,
    );
    const killed = await confirmMutant(
      workspace,
      site(IMPL.lastIndexOf("5") + 1),
      command,
      options,
    );
    if (!survives.ok || !killed.ok) throw new Error("confirmation failed");
    expect(survives.value.survived).toBe(true);
    expect(killed.value.survived).toBe(false);
    expect(await readFile(join(workspace, "impl.mjs"), "utf8")).toBe(IMPL);
  });

  it("tries any site on the line when the survivor has no column", async () => {
    const workspace = await setup();
    const { column: _column, ...old } = site(1);
    const result = await confirmMutant(workspace, old, command, options);
    if (!result.ok) throw result.error;
    expect(result.value.survived).toBe(true);
  });

  it("refuses a column with no mutant", async () => {
    const workspace = await setup();
    const result = await confirmMutant(workspace, site(2), command, options);
    expect(result.ok).toBe(false);
  });
});
