import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { projectOperations } from "../../../src/application/projectOperations.js";
import {
  authenticateResearchEvidence,
  type ProjectEvidence,
} from "../../../src/application/ResearchEvidence.js";
import { projectOperationOutputs } from "../../../src/contracts/projectOperationOutputs.js";
import { digestCanonicalValue } from "../../../src/domain/canonicalDigest.js";
import { researchLauncher } from "../../../src/invention/ResearchRuntime.js";
import { must, service } from "../../fixtures/inventionHarness.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const exported = async () => {
  const runtime = new URL("../dist/domain/", researchLauncher()!);
  const { createEvidence } = await import(new URL("evidence.js", runtime).href);
  const { createEvidenceBundle } = await import(
    new URL("evidenceBundle.js", runtime).href
  );
  const sha256 = "a".repeat(64);
  const unknown = { kind: "unknown", reason: "not-observed" };
  const targets = [
    {
      path: "/fixture",
      sha256,
      format: "esp-flash-image",
      selection: {
        kind: "esp-flash",
        flash_offset: 42,
        partition_table_offset: null,
      },
    },
    {
      path: "/tree",
      sha256,
      format: "directory",
      tree: { algorithm: "rea-directory-tree", version: 1 },
    },
    {
      kind: "url",
      url: "https://example.org/test",
      origin: "https://example.org",
    },
    { kind: "process", pid: 12, start_time: "t", executable_sha256: null },
    { kind: "session", session_kind: "gdb", id: "fixture", target: unknown },
    unknown,
  ];
  const records = targets.map((target) =>
    createEvidence(
      target,
      { id: "fixture", name: "Fixture", version: null },
      { operation: "count", parameters: {}, result: { count: 3 } },
    ),
  );
  return createEvidenceBundle(records) as { records: ProjectEvidence[] };
};

it("retains every REA subject through live and archived project evidence and coverage", async () => {
  const workspace = await createTestTempDirectory("ia-rea-project-");
  must(await service.start({ workspace, name: "Count", goal: "Count inputs" }));
  const run = (name: string, input: Record<string, unknown>) =>
    projectOperations
      .find((op) => op.name === name)!
      .run({ workspace, ...input }, new AbortController().signal);
  const original = await exported();
  const bundle = join(workspace, "evidence.json");
  await writeFile(bundle, JSON.stringify(original));
  const evidence_ids = original.records.map((record) => record.evidence_id);
  const digest = digestCanonicalValue(original);
  expect(
    await run("attach_project_evidence", { bundle, reference: "fixture" }),
  ).toMatchObject({ attachment: { bundle_sha256: digest, evidence_ids } });
  await run("build_requirement_ledger", {
    requirements: [
      {
        id: "C",
        source: { location: "goal" },
        obligation: "Count",
        acceptance: "Count 3",
        node_ids: ["1"],
        evidence_ids,
      },
    ],
  });
  const source = join(workspace, "export.json");
  const { bundle_sha256 } = await run("export_project_bundle", {
    destination: source,
    apply: true,
  });
  const envelope = JSON.parse(await readFile(source, "utf8"));
  const entry = envelope.project.evidence[0];
  expect(entry).toEqual({ sha256: digest, bundle: original });
  await run("import_project_bundle", { source, apply: true });
  for (const scope of [{}, { bundle_sha256 }]) {
    expect(await run("evaluate_requirement_coverage", scope)).toMatchObject({
      total: 1,
    });
    for (const record of original.records) {
      const result = await run("get_project_evidence", {
        ...scope,
        evidence_id: record.evidence_id,
      });
      expect(
        projectOperationOutputs.get_project_evidence.parse(result).evidence,
      ).toEqual(record);
    }
  }
  entry.bundle.records[0].normalized_result.count++;
  entry.sha256 = digestCanonicalValue(entry.bundle);
  envelope.project.records.attachments[0].bundle_sha256 = entry.sha256;
  envelope.bundle_sha256 = digestCanonicalValue(envelope.project);
  await writeFile(source, JSON.stringify(envelope));
  await expect(run("import_project_bundle", { source })).rejects.toThrow(
    /evidence/i,
  );
  await writeFile(
    join(workspace, ".ia", "project-evidence", digest + ".json"),
    JSON.stringify(entry.bundle),
  );
  await expect(run("evaluate_requirement_coverage", {})).rejects.toThrow(
    /evidence/i,
  );
  expect(
    await run("evaluate_requirement_coverage", { bundle_sha256 }),
  ).toMatchObject({ total: 1 });
});

it("rejects unsupported formats, altered manifests and cancellation before authentication", async () => {
  const bundle = await exported();
  const operation = "import_evidence_bundle";
  for (const invalid of [
    { ...bundle, evidence_format: 3 },
    { ...bundle, providers: [] },
  ])
    expect(
      (await authenticateResearchEvidence(invalid, "/fixture", { operation }))
        .ok,
    ).toBe(false);
  expect(
    await authenticateResearchEvidence(bundle, "/fixture", {
      operation,
      signal: AbortSignal.abort(),
    }),
  ).toMatchObject({ ok: false, error: { _tag: "AnalysisCancelledError" } });
});
