import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { z } from "zod";
import { Ajv2020 } from "ajv/dist/2020.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { createInventionService } from "../composition/invention.js";
import { projectOperationOutputs } from "../contracts/projectOperationOutputs.js";
import { projectRecords } from "../domain/invention/projectRecords.js";
import { projectOperations } from "./projectOperations.js";

const row = {
  id: "R1",
  source: { location: "spec.md" },
  obligation: "Count records",
  acceptance: "Report 3",
  node_ids: ["1"],
};
const restore = {
  expected_revision: 1,
  expected_record_revision: 3,
  restore: { from_record_revision: 1, mode: "apply" },
};

const fixture = async () => {
  const workspace = await createTestTempDirectory("ia-requirement-restore-");
  const started = await createInventionService().start({
    workspace,
    name: "Counter",
    goal: "Count records",
    architecture_first: true,
  });
  if (!started.ok) throw started.error;
  const call = (name: string, input: Record<string, unknown>) =>
    projectOperations
      .find((op) => op.name === name)!
      .run({ workspace, ...input }, new AbortController().signal);
  const build = (input: Record<string, unknown>) =>
    call("build_requirement_ledger", input).then((result) =>
      projectOperationOutputs.build_requirement_ledger.parse(result),
    );
  await build({ requirements: [row, { ...row, id: "R2" }] });
  await call("record_acceptance_checkpoint", {
    expected_revision: 1,
    checkpoint: {
      id: "check",
      requirement_ids: ["R1"],
      workload: "3 records",
      environment: { location: "fixture" },
      execution: "untested",
      outcome: "blocked",
    },
  });
  await build({
    requirements: [
      { ...row, acceptance: "Report 4" },
      { ...row, id: "R3" },
    ],
  });
  const path = join(workspace, ".ia", "project-records.json");
  const bytes = () => readFile(path, "utf8");
  const records = async () => projectRecords.parse(JSON.parse(await bytes()));
  return { build, call, bytes, records, path };
};

it("previews and appends a restored matrix without reusing old checkpoints", async () => {
  const { build, call, bytes, records } = await fixture();
  const before = await bytes();
  const previous = await records();
  const changes = {
    from_record_revision: 1,
    added: ["R2"],
    removed: ["R3"],
    changed: ["R1"],
  };
  await expect(
    build({ ...restore, restore: { ...restore.restore, mode: "preview" } }),
  ).resolves.toMatchObject({
    record_revision: 3,
    requirement_version: 3,
    restore: { ...changes, mode: "preview" },
  });
  expect(await bytes()).toBe(before);
  await expect(build(restore)).resolves.toMatchObject({
    revision: 1,
    record_revision: 4,
    requirement_version: 4,
    restore: { ...changes, mode: "apply" },
  });
  const after = await records();
  expect(after.requirement_versions.slice(0, -1)).toEqual(
    previous.requirement_versions,
  );
  expect(after.requirement_versions.at(-1)?.rows).toEqual(
    previous.requirement_versions[0]?.rows,
  );
  expect(after.checkpoints).toEqual(previous.checkpoints);
  await expect(
    call("evaluate_requirement_coverage", {}),
  ).resolves.toMatchObject({
    counts: { stale_checkpoint: 1 },
  });
  await expect(build(restore)).rejects.toThrow("project records revision");
});

it("rejects ambiguous, unguarded, stale and nonhistorical restores without writing", async () => {
  const { build, bytes } = await fixture();
  const before = await bytes();
  for (const invalid of [
    {},
    { ...restore, requirements: [row] },
    { ...restore, expected_revision: undefined },
    { ...restore, expected_record_revision: undefined },
    { ...restore, expected_revision: 2 },
    { ...restore, expected_record_revision: 2 },
    { ...restore, restore: { from_record_revision: 1 } },
    { ...restore, restore: { from_record_revision: 2, mode: "apply" } },
    { ...restore, restore: { from_record_revision: 3, mode: "apply" } },
  ])
    await expect(build(invalid)).rejects.toThrow();
  expect(await bytes()).toBe(before);
});

it("rechecks historical links against the live project for preview and apply", async () => {
  const { build, bytes, records, path } = await fixture();
  const data = await records();
  const original = data.requirement_versions[0]!.rows[0]!;
  original.node_ids = ["1.1"];
  await writeFile(path, JSON.stringify(data));
  const before = await bytes();
  for (const mode of ["preview", "apply"])
    await expect(
      build({ ...restore, restore: { ...restore.restore, mode } }),
    ).rejects.toThrow("Unknown node IDs");
  expect(await bytes()).toBe(before);
});

it("requires the retained evidence bytes even when a historical ID is still attached", async () => {
  const { build, bytes, records, path } = await fixture();
  const data = await records();
  const evidence_ids = ["ev_" + "a".repeat(64)];
  data.requirement_versions[0]!.rows[0]!.evidence_ids = evidence_ids;
  data.attachments.push({
    bundle_sha256: "b".repeat(64),
    reference: "Historical fixture",
    source_location: "fixture.json",
    evidence_ids,
  });
  await writeFile(path, JSON.stringify(data));
  const before = await bytes();
  await expect(build(restore)).rejects.toThrow(
    "Supply an exported REA evidence bundle",
  );
  expect(await bytes()).toBe(before);
});

it("advertises mutually exclusive, guarded restore requests in JSON Schema", () => {
  const schema = projectOperations.find(
    (op) => op.name === "build_requirement_ledger",
  )!.inputSchema;
  const valid = new Ajv2020({ strict: false, validateFormats: false }).compile(
    z.toJSONSchema(schema, { io: "input" }),
  );
  const workspace = process.cwd();
  expect(valid({ workspace, requirements: [row] })).toBe(true);
  expect(valid({ workspace, ...restore })).toBe(true);
  expect(valid({ workspace, ...restore, requirements: [row] })).toBe(false);
  expect(valid({ workspace, restore: restore.restore })).toBe(false);
  expect(valid({ workspace })).toBe(false);
});
