import { join } from "node:path";
import { expect, it } from "vitest";
import { projectOperations } from "../../../src/application/projectOperations.js";
import { writeInventionEvidenceBundle } from "../../../src/composition/inventionEvidence.js";
import { createEvidence } from "../../../src/domain/evidence.js";
import { projectOperationOutputs } from "../../../src/contracts/projectOperationOutputs.js";
import { must, service, split } from "../../fixtures/inventionHarness.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const run = (name: string, input: Record<string, unknown>) =>
  projectOperations
    .find((op) => op.name === name)!
    .run(input, new AbortController().signal);

const search = async (workspace: string, input: Record<string, unknown>) => {
  const result = await run("get_project_context", {
    workspace,
    view: "knowledge",
    ...input,
  });
  return projectOperationOutputs.get_project_context.parse(result);
};

const setup = async () => {
  const workspace = await createTestTempDirectory("ia-search-");
  must(await service.start({ workspace, name: "Index", goal: "Lookup" }));
  await split(workspace, "1", ["Left", "Right"]);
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
  const evidence_bundle = join(workspace, "evidence.json");
  await writeInventionEvidenceBundle(
    evidence_bundle,
    [record],
    "gather_invention_knowledge",
  );
  const { evidence_id } = record;
  const { revision } = must(
    await service.recordKnowledge({
      workspace,
      evidence_bundle,
      node_id: "1.1",
      what_it_is: "a[b] index",
      what_it_does: "ab",
      how_it_works: "x".repeat(3500) + "A[B] suffix",
      sources: [{ basis: "derived", reference: "A[b] research", evidence_id }],
    }),
  );
  const destination = join(workspace, "project.json");
  const { bundle_sha256 } = await run("export_project_bundle", {
    workspace,
    destination,
    apply: true,
  });
  await run("import_project_bundle", {
    workspace,
    source: destination,
    apply: true,
  });
  must(
    await service.decide({
      workspace,
      node_id: "1.1",
      decision: {
        kind: "atomic_fact",
        statement: "A[b] exists",
        sources: [{ basis: "inferred", reference: "A[b] inference" }],
      },
    }),
  );
  return { workspace, bundle_sha256, revision, evidence_id };
};

it("pages literal knowledge hits and retains citation identity across archived and live revisions", async () => {
  const { workspace, bundle_sha256, revision, evidence_id } = await setup();
  const query = " a[b] ";
  const archive = { query, bundle_sha256, expected_revision: revision };
  const page = await search(workspace, { ...archive, offset: 1, limit: 1 });
  expect(page).toMatchObject({
    revision,
    bundle_sha256,
    total: 3,
    matches: [
      {
        node_id: "1.1",
        field: "how_it_works",
        excerpt: expect.stringContaining("A[B] suffix"),
      },
    ],
  });
  expect(await search(workspace, { query, offset: 2 })).toMatchObject({
    total: 5,
    matches: [
      {
        field: "knowledge.sources",
        basis: "derived",
        source_index: 0,
        evidence_id,
      },
      { field: "statement", excerpt: "A[b] exists" },
      { field: "decision.sources", basis: "inferred", source_index: 0 },
    ],
  });
  expect(await search(workspace, { query: evidence_id })).toMatchObject({
    total: 1,
    matches: [{ evidence_id }],
  });
  expect(await search(workspace, { query: "inferred" })).toMatchObject({
    total: 1,
  });
  expect(await search(workspace, { ...archive, node_id: "1.2" })).toMatchObject(
    { total: 0, matches: [] },
  );
  expect(await search(workspace, { ...archive, offset: 3 })).toMatchObject({
    total: 3,
    matches: [],
  });
});

it("rejects invalid knowledge requests and preserves default navigation", async () => {
  const { workspace, revision } = await setup();
  expect(await run("get_project_context", { workspace })).toMatchObject({
    name: "Index",
  });
  const query = "index";
  await expect(
    search(workspace, { query, expected_revision: revision }),
  ).rejects.toThrow(/revision/);
  await expect(search(workspace, { query, node_id: "1.2.1" })).rejects.toThrow(
    /node/,
  );
  for (const invalid of [
    {},
    { query: " " },
    { query, limit: 501 },
    { query, offset: -1 },
    { query, view: "summary" },
  ])
    await expect(search(workspace, invalid)).rejects.toThrow();
});
