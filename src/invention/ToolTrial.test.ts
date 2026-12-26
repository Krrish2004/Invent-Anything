import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createInventionService } from "../composition/invention.js";
import { writeInventionEvidenceBundle } from "../composition/inventionEvidence.js";
import { createEvidence } from "../domain/evidence.js";
import { InventionLedgerFile } from "./InventionLedgerFile.js";
import { declareTool } from "./ToolRequirements.js";
import {
  prepareToolDesign,
  submitToolTrial,
  type ToolTrial,
} from "./ToolTrial.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

const js = `import { readFileSync } from "node:fs";\nconsole.log(JSON.stringify(readFileSync(0, "utf8").length));\n`;
const rust = `use std::io::{self, Read};\nfn main() {\n    let mut bytes = Vec::new();\n    io::stdin().read_to_end(&mut bytes).unwrap();\n    println!("{}", bytes.len());\n}\n`;

const setup = async (
  language: ToolTrial["language"] = "javascript",
  confidence: "observed" | "inferred" = "observed",
) => {
  const workspace = await mkdtemp(join(tmpdir(), "ia-tool-trial-test-"));
  directories.push(workspace);
  const service = createInventionService();
  const name = "length_tool";
  const goal = "Count the length of stdin and print the result as JSON.";
  const started = await service.start({
    workspace,
    name,
    goal,
    architecture_first: true,
  });
  if (!started.ok) throw started.error;
  await declareTool(workspace, {
    id: name,
    description: goal,
    language,
    reference: "fixture",
    depends_on: [],
  });
  const evidence = createEvidence(
    undefined,
    { id: "fixture", name: "Fixture", version: null },
    {
      operation: "inspect_artifact",
      parameters: {},
      result: { mechanism: "read stdin and report its length" },
      confidence,
    },
  );
  const bundle = join(workspace, "evidence.json");
  const written = await writeInventionEvidenceBundle(
    bundle,
    [evidence],
    "fixture",
  );
  if (!written.ok) throw written.error;
  const trial: ToolTrial = {
    language,
    source: language === "rust" ? rust : js,
    cases: [
      { input: "abc\n", expected: 4 },
      { input: "", expected: 0 },
    ],
    how_it_works: "Read up to EOF, calculate length and serialize the result.",
    interface: "Read stdin and emit a JSON number.",
    approach: "Count the complete input to end of file.",
    test_plan: "Check both nonempty and empty input.",
    reference: "fixture",
    evidence_bundle: bundle,
    evidence_id: evidence.evidence_id,
  };
  const ledger = async () => {
    const loaded = await new InventionLedgerFile().read(workspace, "fixture");
    if (!loaded.ok || loaded.value === null)
      throw new Error("Missing fixture ledger");
    return loaded.value;
  };
  return { workspace, service, trial, ledger };
};

describe("tool trial submission", () => {
  it("saves the grounded architecture before source exists and verifies real JavaScript cases", async () => {
    const { workspace, service, trial, ledger } = await setup();
    const design = await prepareToolDesign(service, workspace, trial);
    expect(
      await readFile(join(workspace, design.architecture_file), "utf8"),
    ).toContain(trial.evidence_id);
    expect(await readdir(workspace)).not.toContain("trials");

    const received = await submitToolTrial(service, workspace, trial);
    expect(received.source).toMatch(/\/tool\.mjs$/u);
    expect(await readFile(join(workspace, received.source), "utf8")).toBe(js);
    const current = await ledger();
    expect(current.nodes["1"]?.build).toMatchObject({
      passed: true,
      files: [{ path: received.source, sha256: received.source_sha256 }],
      test_files: [{ path: expect.stringMatching(/acceptance\.test\.mjs$/u) }],
    });
    const submit = vi.spyOn(service, "submitBuild");
    await expect(submitToolTrial(service, workspace, trial)).resolves.toEqual(
      received,
    );
    expect(submit).not.toHaveBeenCalled();
    expect((await ledger()).revision).toBe(current.revision);
  });

  it("records a failed case and accepts a corrected trial without overwriting files", async () => {
    const { workspace, service, trial, ledger } = await setup();
    const bad = "console.log(JSON.stringify(42));\n";
    await writeFile(join(workspace, "tool.mjs"), "user notes\n");
    await expect(
      submitToolTrial(service, workspace, { ...trial, source: bad }),
    ).rejects.toThrow("Tool acceptance tests failed");
    const failed = (await ledger()).nodes["1"]?.build;
    expect(failed?.passed).toBe(false);
    const oldSource = failed?.files[0]?.path;
    if (!oldSource) throw new Error("Failed trial source not recorded");
    const corrected = await submitToolTrial(service, workspace, trial);
    expect(corrected.source).not.toBe(oldSource);
    expect(await readFile(join(workspace, oldSource), "utf8")).toBe(bad);
    expect(await readFile(join(workspace, "tool.mjs"), "utf8")).toBe(
      "user notes\n",
    );
  });

  it("does not write implementation or a plan for evidence outside the bundle", async () => {
    const { workspace, service, trial, ledger } = await setup();
    await expect(
      submitToolTrial(service, workspace, {
        ...trial,
        evidence_id: `ev_${"a".repeat(64)}`,
      }),
    ).rejects.toThrow("is not in bundle");
    expect(await readdir(workspace)).not.toContain("trials");
    expect((await ledger()).revision).toBe(1);
  });

  it("does not promote an inferred REA record to grounded architecture", async () => {
    const { workspace, service, trial, ledger } = await setup(
      "javascript",
      "inferred",
    );
    await expect(prepareToolDesign(service, workspace, trial)).rejects.toThrow(
      "is inferred",
    );
    expect((await ledger()).revision).toBe(1);
  });

  it.skipIf(spawnSync("rustc", ["--version"], { timeout: 3000 }).status !== 0)(
    "compiles Rust and verifies the compiled tool against the cases",
    async () => {
      const { workspace, service, trial, ledger } = await setup("rust");
      const submitted = await submitToolTrial(service, workspace, trial);
      expect(submitted.source).toMatch(/\/tool\.rs$/u);
      expect((await ledger()).nodes["1"]?.build?.passed).toBe(true);
    },
  );
});
