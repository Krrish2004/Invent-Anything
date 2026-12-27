import { execFile } from "node:child_process";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { createEvidence } from "../../../src/domain/evidence.js";
import {
  createImmutableEvidenceBundle,
  serializeEvidenceBundle,
} from "../../../src/domain/evidenceBundle.js";
import { connectLocalToolsMcp } from "../../fixtures/localToolsMcp.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const execute = promisify(execFile);
const launcher = fileURLToPath(
  new URL("../../../scripts/ia.mjs", import.meta.url),
);

const setup = async () => {
  const workspace = await createTestTempDirectory("ia-project-public-");
  const env = {
    IA_TOOL_HOME: join(workspace, "registry"),
    IA_MCP_TOOL_CATALOG_PROFILE: "full",
    IA_LOG_LEVEL: "silent",
  };
  const { call } = await connectLocalToolsMcp(env);
  const mcp = async (name: string, input: Record<string, unknown> = {}) => {
    const result = await call(name, { workspace, ...input });
    expect(
      result.isError,
      `${name}: ${JSON.stringify(result.content)}`,
    ).not.toBe(true);
    return result.structuredContent;
  };
  const cli = async (
    command: string,
    options: Record<string, unknown> = {},
  ) => {
    const result = await execute(
      process.execPath,
      [launcher, command, JSON.stringify({ workspace, ...options }), "--json"],
      {
        cwd: workspace,
        env: { PATH: process.env.PATH, ...env },
        timeout: 15_000,
      },
    );
    return JSON.parse(result.stdout) as Record<string, unknown>;
  };
  await mcp("start_invention", {
    name: "Counter",
    goal: "Count each input record",
    architecture_first: true,
  });
  const record = createEvidence(
    undefined,
    { id: "fixture", name: "Fixture", version: null },
    {
      operation: "check_build_task",
      parameters: {},
      result: { count: 3 },
      confidence: "observed",
    },
  );
  const bundle = join(workspace, "evidence.json");
  await writeFile(
    bundle,
    serializeEvidenceBundle(createImmutableEvidenceBundle([record])),
  );
  const evidence_ids = [record.evidence_id];
  const requirement = {
    id: "REQ-1",
    source: { location: "original.md", section: "2" },
    obligation: "Count input records",
    acceptance: "Print 3 after three inputs",
    node_ids: ["1"],
    evidence_ids,
  };
  return { workspace, mcp, cli, call, bundle, evidence_ids, requirement };
};

it("carries validated evidence and a replayable project through public export, import and archived navigation", async () => {
  const { workspace, bundle, evidence_ids, requirement, mcp, cli, call } =
    await setup();
  await cli("attach-project-evidence", { bundle, reference: "REA fixture" });
  await mcp("build_requirement_ledger", { requirements: [requirement] });
  const destination = join(workspace, "portable.json");
  await expect(
    mcp("export_project_bundle", { destination }),
  ).resolves.toMatchObject({ applied: false, replay: "matched" });
  expect(await readdir(workspace)).not.toContain("portable.json");
  const exported = await cli("export-project-bundle", {
    destination,
    apply: true,
    expected_revision: 1,
  });
  const bundle_sha256 = exported.bundle_sha256;
  expect(bundle_sha256).toMatch(/^[a-f0-9]{64}$/u);
  const recipient = await createTestTempDirectory("ia-project-recipient-");
  await expect(
    cli("import-project-bundle", { workspace: recipient, source: destination }),
  ).resolves.toMatchObject({ applied: false, bundle_sha256 });
  expect(await readdir(recipient)).toEqual([]);
  const tampered = join(workspace, "tampered.json");
  await writeFile(
    tampered,
    (await readFile(destination, "utf8")).replace("Counter", "Changed"),
  );
  const rejected = await call("import_project_bundle", {
    workspace: recipient,
    source: tampered,
    apply: true,
  });
  expect(rejected.isError).toBe(true);
  expect(JSON.stringify(rejected.content)).toContain("SHA-256");
  expect(await readdir(recipient)).toEqual([]);
  await mcp("import_project_bundle", {
    workspace: recipient,
    source: destination,
    apply: true,
    expected_sha256: bundle_sha256,
  });
  expect(await readdir(join(recipient, ".ia"))).toEqual(["project-bundles"]);
  await expect(
    mcp("get_project_evidence", {
      workspace: recipient,
      bundle_sha256,
      evidence_id: evidence_ids[0],
      expected_revision: 1,
    }),
  ).resolves.toMatchObject({
    evidence: { evidence_id: evidence_ids[0] },
    sources: [{ reference: "REA fixture" }],
  });
  await expect(
    cli("get-project-context", {
      workspace: recipient,
      bundle_sha256,
      view: "architecture",
    }),
  ).resolves.toMatchObject({ revision: 1, architecture: { ready: false } });
});

it("persists requirement, unknown, session and acceptance changes across public CLI and MCP calls", async () => {
  const { bundle, evidence_ids, requirement, mcp, cli } = await setup();
  await mcp("attach_project_evidence", { bundle, reference: "REA fixture" });
  const first = await mcp("build_requirement_ledger", {
    requirements: [requirement],
  });
  if (
    typeof first !== "object" ||
    first === null ||
    !("requirement_version" in first) ||
    typeof first.requirement_version !== "number"
  )
    throw new Error("Expected a numeric requirement_version in the response.");
  await mcp("build_requirement_ledger", {
    requirements: [
      { ...requirement, acceptance: "Return 3 for the approved fixture" },
    ],
  });
  await expect(
    mcp("find_changed_requirements", {
      from_record_revision: first.requirement_version,
    }),
  ).resolves.toMatchObject({ changed: ["REQ-1"] });
  const unknown = {
    id: "UNK-1",
    question: "What constitutes a record?",
    requirement_ids: ["REQ-1"],
    node_ids: ["1"],
    resolution_condition: "Observe the reference parser",
    next_step: "Request the reference fixture",
  };
  await cli("record-project-unknown", { unknown });
  await mcp("update_project_unknown", {
    unknown: { ...unknown, next_step: "Check the supplied fixture" },
  });
  await expect(mcp("list_project_unknowns")).resolves.toMatchObject({
    unknowns: [
      { id: "UNK-1", status: "open", next_step: "Check the supplied fixture" },
    ],
  });
  await mcp("verify_project_unknown", {
    id: "UNK-1",
    verdict: "resolved",
    explanation: "The reference evidence covers the fixture",
    evidence_ids,
    expected_revision: 1,
  });
  const checkpoint = {
    requirement_ids: ["REQ-1"],
    workload: "approved three-record fixture",
    environment: { location: "REA fixture", version: "1" },
    outcome: "passed",
    execution: "real",
    evidence_ids,
  };
  await cli("record-acceptance-checkpoint", {
    expected_revision: 1,
    checkpoint: {
      ...checkpoint,
      id: "base",
      measurements: [{ name: "elapsed", value: 12, unit: "ms" }],
    },
  });
  await mcp("record_acceptance_checkpoint", {
    expected_revision: 1,
    checkpoint: {
      ...checkpoint,
      id: "new",
      measurements: [{ name: "elapsed", value: 9, unit: "ms" }],
    },
  });
  await expect(mcp("evaluate_requirement_coverage")).resolves.toMatchObject({
    requirements: [{ status: "real_pass_recorded" }],
  });
  await expect(
    mcp("compare_product_versions", {
      left: { checkpoint_id: "base" },
      right: { checkpoint_id: "new" },
    }),
  ).resolves.toMatchObject({ comparable: true, metrics: [{ delta: -3 }] });
  await cli("project-session", {
    action: "select",
    node_id: "1",
    requirement_id: "REQ-1",
  });
  await expect(mcp("project_session")).resolves.toMatchObject({
    selection: { node_id: "1", requirement_id: "REQ-1" },
  });
  await mcp("reset_project_session");
  await expect(cli("project-session")).resolves.toMatchObject({
    selection: null,
  });
  await expect(mcp("list_acceptance_checkpoints")).resolves.toMatchObject({
    total: 2,
  });
  await mcp("record_invention_knowledge", {
    node_id: "1",
    what_it_is: "A counter",
    what_it_does: "Counts records",
    sources: [{ basis: "observed", reference: "fixture" }],
  });
  await expect(
    mcp("compare_project_revisions", { from_revision: 1 }),
  ).resolves.toMatchObject({
    from_revision: 1,
    to_revision: 2,
    changed: [{ node_id: "1", fields: ["knowledge"] }],
  });
  await expect(mcp("list_project_unknowns")).resolves.toMatchObject({
    unknowns: [{ current_status: "needs_recheck" }],
  });
});
