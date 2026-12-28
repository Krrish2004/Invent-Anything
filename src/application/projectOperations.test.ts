import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createInventionService } from "../composition/invention.js";
import { writeInventionEvidenceBundle } from "../composition/inventionEvidence.js";
import { createEvidence } from "../domain/evidence.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { projectOperations } from "./projectOperations.js";

const signal = new AbortController().signal;
const invoke = (
  name: string,
  input: Record<string, unknown>,
  abort = signal,
) => {
  const op = projectOperations.find((operation) => operation.name === name);
  if (op === undefined) throw new Error(`Unknown test operation ${name}`);
  return op.run(input, abort);
};

const fixture = async () => {
  const workspace = await createTestTempDirectory("ia-project-records-");
  const service = createInventionService();
  const started = await service.start({
    workspace,
    name: "Counter",
    goal: "Count records accurately",
    architecture_first: true,
  });
  if (!started.ok) throw started.error;
  const evidence = createEvidence(
    undefined,
    { id: "fixture", name: "Fixture", version: null },
    {
      operation: "check_build_task",
      parameters: {},
      result: { count: 3 },
      confidence: "observed",
    },
  );
  const bundle = join(workspace, "reference.json");
  const written = await writeInventionEvidenceBundle(
    bundle,
    [evidence],
    "test",
  );
  if (!written.ok) throw written.error;
  const requirement = {
    id: "R-1",
    source: { location: "requirements.md", section: "2" },
    obligation: "Count ordered records",
    acceptance: "Report 3 for the fixture",
    node_ids: ["1"],
  };
  const call = (name: string, input: Record<string, unknown> = {}) =>
    invoke(name, { workspace, ...input });
  return { workspace, service, evidence, bundle, requirement, call };
};

it("retains authenticated evidence in a portable bundle without replacing a live ledger", async () => {
  const { call, workspace, bundle, evidence, requirement } = await fixture();
  await call("attach_project_evidence", {
    bundle,
    reference: "REA test fixture",
  });
  await call("build_requirement_ledger", {
    requirements: [{ ...requirement, evidence_ids: [evidence.evidence_id] }],
  });
  const destination = join(workspace, "snapshot.json");
  await expect(
    call("export_project_bundle", { destination }),
  ).resolves.toMatchObject({
    applied: false,
    evidence_bundles: 1,
    replay: "matched",
  });
  expect(await readdir(workspace)).not.toContain("snapshot.json");
  const exported = await call("export_project_bundle", {
    destination,
    apply: true,
  });
  expect(exported.applied).toBe(true);
  const bundle_sha256 = exported.bundle_sha256;
  const other = await createTestTempDirectory("ia-project-import-");
  const read = (name: string, input: Record<string, unknown> = {}) =>
    invoke(name, { workspace: other, ...input });
  await expect(
    read("import_project_bundle", { source: destination }),
  ).resolves.toMatchObject({ applied: false, bundle_sha256 });
  expect(await readdir(other)).toEqual([]);
  await read("import_project_bundle", {
    source: destination,
    apply: true,
    expected_sha256: bundle_sha256,
  });
  expect(await readdir(join(other, ".ia"))).toEqual(["project-bundles"]);
  await expect(
    read("get_project_evidence", {
      bundle_sha256,
      evidence_id: evidence.evidence_id,
      expected_revision: 1,
    }),
  ).resolves.toMatchObject({
    evidence: { evidence_id: evidence.evidence_id },
    sources: [{ reference: "REA test fixture" }],
  });
  await expect(
    read("get_project_context", { bundle_sha256, view: "architecture" }),
  ).resolves.toMatchObject({ revision: 1, architecture: { ready: false } });
  const tampered = join(workspace, "tampered.json");
  const bytes = await readFile(destination, "utf8");
  await writeFile(tampered, bytes.replace("Counter", "Different"));
  await expect(
    read("import_project_bundle", { source: tampered, apply: true }),
  ).rejects.toThrow("SHA-256");
});

it("tracks unknowns, revision changes, measured checkpoints and uncertainty across session reset", async () => {
  const { call, workspace, bundle, evidence, requirement, service } =
    await fixture();
  await call("attach_project_evidence", { bundle, reference: "REA fixture" });
  const first = await call("build_requirement_ledger", {
    requirements: [requirement],
  });
  const second = await call("build_requirement_ledger", {
    requirements: [
      { ...requirement, acceptance: "Count all three example records" },
    ],
  });
  await expect(
    call("find_changed_requirements", {
      from_record_revision: first.requirement_version,
      to_record_revision: second.requirement_version,
    }),
  ).resolves.toMatchObject({ changed: ["R-1"] });
  const unknown = {
    id: "U-1",
    question: "How does the reference count partial records?",
    requirement_ids: ["R-1"],
    node_ids: ["1"],
    resolution_condition: "Observe the reference handling partial input",
    next_step: "Collect a fixture",
    requested_from_user: "Supply a reference input",
  };
  await call("record_project_unknown", { unknown });
  await expect(call("evaluate_requirement_coverage")).resolves.toMatchObject({
    requirements: [{ status: "open_unknowns" }],
  });
  const checked = {
    id: "U-1",
    verdict: "resolved",
    explanation: "The fixture exercises the condition",
    expected_revision: 1,
  };
  await expect(
    call("verify_project_unknown", {
      ...checked,
      evidence_ids: [`ev_${"b".repeat(64)}`],
    }),
  ).rejects.toThrow("Unknown attached evidence");
  await call("verify_project_unknown", {
    ...checked,
    evidence_ids: [evidence.evidence_id],
  });
  const checkpoint = {
    requirement_ids: ["R-1"],
    workload: "three-record fixture",
    environment: { location: "test-runner", version: "1" },
    execution: "real",
    outcome: "passed",
    evidence_ids: [evidence.evidence_id],
  };
  for (const [id, value] of [
    ["baseline", 10],
    ["candidate", 6],
  ] as const)
    await call("record_acceptance_checkpoint", {
      expected_revision: 1,
      checkpoint: {
        ...checkpoint,
        id,
        measurements: [{ name: "elapsed", unit: "ms", value }],
      },
    });
  await expect(
    call("compare_product_versions", {
      left: { checkpoint_id: "baseline" },
      right: { checkpoint_id: "candidate" },
    }),
  ).resolves.toMatchObject({
    comparable: true,
    metrics: [{ baseline: 10, candidate: 6, delta: -4 }],
  });
  await expect(call("evaluate_requirement_coverage")).resolves.toMatchObject({
    requirements: [{ status: "real_pass_recorded" }],
  });
  const review = { checks: ["resolved_questions"] };
  const report = await call("evaluate_requirement_coverage", { review });
  expect(report).toMatchObject({ findings: [], review: { passed: true } });
  const { replay } = report.review as { replay: unknown };
  await expect(
    call("evaluate_requirement_coverage", { review: replay }),
  ).resolves.toEqual(report);
  await call("record_acceptance_checkpoint", {
    expected_revision: 1,
    checkpoint: { ...checkpoint, id: "mock", execution: "simulated" },
  });
  await expect(
    call("evaluate_requirement_coverage", { review: replay }),
  ).rejects.toThrow("Review inputs changed");
  await expect(
    call("evaluate_requirement_coverage", { review }),
  ).resolves.toMatchObject({
    review: { passed: false },
    findings: expect.arrayContaining([
      expect.objectContaining({ status: "simulated_pass_recorded" }),
    ]),
  });
  await call("project_session", {
    action: "select",
    node_id: "1",
    requirement_id: "R-1",
  });
  await expect(call("project_session")).resolves.toMatchObject({
    selection: { node_id: "1", requirement_id: "R-1", revision: 1 },
  });
  await call("reset_project_session");
  await expect(call("project_session")).resolves.toMatchObject({
    selection: null,
  });
  await expect(call("list_acceptance_checkpoints")).resolves.toMatchObject({
    total: 3,
  });
  await call("build_requirement_ledger", { requirements: [requirement] });
  await expect(call("list_project_unknowns")).resolves.toMatchObject({
    unknowns: [{ current_status: "needs_recheck" }],
  });
  await call("verify_project_unknown", {
    ...checked,
    evidence_ids: [evidence.evidence_id],
  });
  const knowledge = await service.recordKnowledge({
    workspace,
    node_id: "1",
    what_it_is: "A counter",
    what_it_does: "Counts",
    sources: [{ basis: "derived", reference: "fixture" }],
  });
  if (!knowledge.ok) throw knowledge.error;
  await expect(
    call("compare_project_revisions", { from_revision: 1 }),
  ).resolves.toMatchObject({
    from_revision: 1,
    to_revision: 2,
    changed: [{ node_id: "1", fields: ["knowledge"] }],
  });
  await expect(call("list_project_unknowns")).resolves.toMatchObject({
    unknowns: [{ current_status: "needs_recheck" }],
  });
  await expect(
    call("verify_project_unknown", {
      ...checked,
      evidence_ids: [evidence.evidence_id],
    }),
  ).rejects.toThrow("revision is 2, expected 1");
});

it("requires grounded evidence for each current pass in live and archived reviews", async () => {
  const { workspace, call, requirement, bundle, evidence } = await fixture();
  await call("attach_project_evidence", {
    bundle,
    reference: "Observed fixture",
  });
  await call("build_requirement_ledger", { requirements: [requirement] });
  for (const id of ["first", "second"]) {
    await call("record_acceptance_checkpoint", {
      expected_revision: 1,
      checkpoint: {
        id,
        requirement_ids: ["R-1"],
        workload: "records",
        environment: { location: "fixture" },
        execution: "real",
        outcome: "passed",
        evidence_ids: [evidence.evidence_id],
      },
    });
  }
  const path = join(workspace, ".ia", "project-records.json");
  const records = JSON.parse(await readFile(path, "utf8"));
  records.checkpoints[1].evidence_ids = [];
  await writeFile(path, JSON.stringify(records));
  const destination = join(workspace, "unsubstantiated.json");
  await call("export_project_bundle", { destination, apply: true });
  const archive = await call("import_project_bundle", {
    source: destination,
    apply: true,
  });
  for (const scope of [{}, { bundle_sha256: archive.bundle_sha256 }]) {
    await expect(
      call("evaluate_requirement_coverage", {
        ...scope,
        review: { checks: [] },
      }),
    ).rejects.toThrow("observed or derived");
  }
});

it("refuses invalid or cancelled operations before workspace writes", async () => {
  const workspace = await createTestTempDirectory("ia-project-cancel-");
  await expect(
    invoke("reset_project_session", { workspace: "relative" }),
  ).rejects.toThrow("absolute local filesystem path");
  await expect(
    invoke("reset_project_session", { workspace }, AbortSignal.abort()),
  ).rejects.toThrow();
  expect(await readdir(workspace)).toEqual([]);
});

it("refuses a passing checkpoint when its retained evidence has changed", async () => {
  const { call, workspace, bundle, evidence, requirement } = await fixture();
  await call("attach_project_evidence", { bundle, reference: "REA fixture" });
  await call("build_requirement_ledger", { requirements: [requirement] });
  await call("record_acceptance_checkpoint", {
    expected_revision: 1,
    checkpoint: {
      id: "original",
      requirement_ids: ["R-1"],
      workload: "fixture",
      environment: { location: "test", version: "1" },
      execution: "real",
      outcome: "passed",
      evidence_ids: [evidence.evidence_id],
    },
  });
  const retained = join(workspace, ".ia", "project-evidence");
  const copies = await readdir(retained);
  expect(copies).toHaveLength(1);
  await writeFile(join(retained, copies[0]!), "{}\n");
  await expect(call("evaluate_requirement_coverage")).rejects.toThrow(
    /bundle schema/u,
  );
  await expect(
    call("record_acceptance_checkpoint", {
      expected_revision: 1,
      checkpoint: {
        id: "invalidated",
        requirement_ids: ["R-1"],
        workload: "fixture",
        environment: { location: "test", version: "1" },
        execution: "real",
        outcome: "passed",
        evidence_ids: [evidence.evidence_id],
      },
    }),
  ).rejects.toThrow(/bundle schema/u);
  await expect(call("list_acceptance_checkpoints")).resolves.toMatchObject({
    total: 1,
  });
});
