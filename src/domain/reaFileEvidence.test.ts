import { expect, it } from "vitest";
import {
  parseImmutableEvidenceBundle,
  serializeEvidenceBundle,
} from "./evidenceBundle.js";

// Fixed output from rea-main 7.1.0 createEvidence + createEvidenceBundle.
const sha256 = "a".repeat(64);
const provider = { id: "fixture", name: "Fixture", version: null };
const record = {
  evidence_id:
    "ev_ff385dc586cd13c37d2cc9a3455a2e93d19a3f752a9939d2ca9d982ce819a19e",
  evidence_format: 2,
  subject: {
    identity: {
      kind: "file",
      sha256,
      selection: null,
      format: "file",
      architecture: null,
    },
    name: "sample.txt",
    local_path: "/sample.txt",
  },
  provider,
  analysis_profile: null,
  predicate_type: "rea.analysis",
  operation: "count",
  parameters: {},
  raw_result: null,
  normalized_result: { count: 3 },
  confidence: "observed",
  authority: "shipped-artifact",
  environment: null,
  limitations: [],
  relationship_coverage: null,
  locations: [],
  evidence_links: [],
};
const exported = {
  evidence_format: 2,
  artifacts: [{ digest: { sha256 }, format: "file", architecture: null }],
  providers: [provider],
  environments: [],
  scenarios: [],
  captures: [],
  unknowns: [],
  records: [record],
};

it("retains REA file identity through IA storage and reauthentication", () => {
  const accepted = parseImmutableEvidenceBundle(exported);
  expect(accepted.records[0]?.evidence_id).toBe(record.evidence_id);
  expect(accepted.records[0]?.subject?.digest.sha256).toBe(sha256);
  expect(() =>
    parseImmutableEvidenceBundle({
      ...accepted,
      records: [{ ...accepted.records[0], subject: null }],
    }),
  ).toThrow("requires its subject");
  expect(
    parseImmutableEvidenceBundle(JSON.parse(serializeEvidenceBundle(accepted))),
  ).toEqual(accepted);
});

it("rejects changed REA results, manifests, mixed revisions and unsupported selections", () => {
  for (const changed of [
    { ...exported, evidence_format: 3 },
    { ...exported, artifacts: [] },
    { ...exported, records: [{ ...record, evidence_format: 1 }] },
    { ...exported, records: [{ ...record, normalized_result: { count: 4 } }] },
    {
      ...exported,
      records: [
        {
          ...record,
          subject: {
            ...record.subject,
            identity: { ...record.subject.identity, selection: {} },
          },
        },
      ],
    },
  ])
    expect(() => parseImmutableEvidenceBundle(changed)).toThrow();
});
