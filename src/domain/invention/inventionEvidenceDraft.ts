import { artifactInspectionResultSchema } from "../artifactInspection.js";
import {
  digestEvidenceRecord,
  type DraftRecord,
  type EvidenceDigest,
  type PayloadDigests,
} from "./inventionEvidenceDigest.js";
import { DEVICE_DIGESTS } from "./inventionEvidenceDigestDevice.js";
import { FIRMWARE_DIGESTS } from "./inventionEvidenceDigestFirmware.js";
import { KERNEL_DIGESTS } from "./inventionEvidenceDigestKernel.js";
import type { InventionKnowledge } from "./inventionLedger.js";

export type { DraftRecord };

/** A knowledge draft plus the questions the evidence leaves open. */
export type EvidenceDraft = Required<InventionKnowledge> & {
  readonly gaps: string[];
};

const TEXT_LIMIT = 4000;
const GAP_LIMIT = 2000;
const SOURCE_LIMIT = 32;
const NO_DOES = "No evidence describes what it does yet.";
const NO_WORKS = "No evidence describes how it works yet.";
const OBSERVATION_KINDS = [
  "root-manifest",
  "container-header",
  "reconstruction",
  "integrity",
] as const;
/** Payload digests by operation; the first table that knows an operation digests it. */
const TABLES: readonly PayloadDigests[] = [
  KERNEL_DIGESTS,
  DEVICE_DIGESTS,
  FIRMWARE_DIGESTS,
];

const cap = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;

const inspectionOf = (record: DraftRecord) => {
  if (record.operation !== "inspect_artifact") return undefined;
  const parsed = artifactInspectionResultSchema.safeParse(
    record.normalized_result,
  );
  return parsed.success ? parsed.data : undefined;
};

type Inspection = NonNullable<ReturnType<typeof inspectionOf>>;

const observationLines = (
  observations: readonly { kind: string; subject: string }[],
): string[] =>
  OBSERVATION_KINDS.flatMap((kind) => {
    const subjects = observations
      .filter((observation) => observation.kind === kind)
      .map((observation) => observation.subject);
    return subjects.length > 0 ? [`${kind}: ${subjects.join("; ")}`] : [];
  });

/** What a parsed inspect_artifact record states. */
const inspectionDigest = (inspection: Inspection): EvidenceDigest => ({
  shape: `${inspection.subject.root_format} artifact (sha256 ${inspection.subject.root_sha256.slice(0, 12)})`,
  does: inspection.hypotheses.map(
    (hypothesis) => `${hypothesis.statement} (${hypothesis.confidence})`,
  ),
  works: observationLines(inspection.observations),
  gaps: [
    ...inspection.unexplored_branches.map((branch) =>
      branch.next_probe === null
        ? branch.detail
        : `${branch.detail} (next probe: ${branch.next_probe.operation} — ${branch.next_probe.rationale})`,
    ),
    ...inspection.contradictions.map(({ statement }) => statement),
  ],
});

/** What any other record states: its digest, its limitations, and a gap when it states no fact. */
const recordDigest = (record: DraftRecord): EvidenceDigest => {
  const digest = digestEvidenceRecord(record, TABLES);
  const silent = digest.does.length + digest.works.length === 0;
  const none = `${record.operation} (${record.predicate_type}): no facts drafted from this record`;
  return {
    ...digest,
    gaps: [...digest.gaps, ...record.limitations, ...(silent ? [none] : [])],
  };
};

const digestOf = (record: DraftRecord): EvidenceDigest => {
  const inspection = inspectionOf(record);
  if (inspection === undefined) return recordDigest(record);
  const digest = inspectionDigest(inspection);
  return {
    ...digest,
    gaps: [...new Set([...digest.gaps, ...record.limitations])],
  };
};

const answer = (lines: readonly string[], none: string): string =>
  lines.length > 0 ? cap(lines.join("\n"), TEXT_LIMIT) : none;

const uniqueRecords = (records: readonly DraftRecord[]): DraftRecord[] => {
  const unique = new Map<string, DraftRecord>();
  for (const record of records)
    if (!unique.has(record.evidence_id)) unique.set(record.evidence_id, record);
  return [...unique.values()];
};

/** True when a draft states no fact about what its subject does or how it works. */
export const evidenceDraftStatesNothing = (
  draft: Pick<EvidenceDraft, "what_it_does" | "how_it_works">,
): boolean => {
  const { what_it_does: does, how_it_works: works } = draft;
  return does === NO_DOES && works === NO_WORKS;
};

/** Draft a node's knowledge from Evidence records; absent answers become gaps. */
export const draftKnowledgeFromEvidence = (
  records: readonly DraftRecord[],
  title: string,
): EvidenceDraft => {
  const unique = uniqueRecords(records);
  const cited = unique.slice(0, SOURCE_LIMIT);
  const digests = cited.map(digestOf);
  const does = digests.flatMap((digest) => digest.does);
  const works = digests.flatMap((digest) => digest.works);
  const [shape] = digests.flatMap((digest, index) =>
    cited[index]?.operation === "inspect_artifact" ? [] : (digest.shape ?? []),
  );
  const inspection = digests.find((digest) => digest.shape !== undefined);
  const format = cited.find((record) => record.subject?.format !== undefined)
    ?.subject?.format;
  const artifact = format === undefined ? undefined : `${format} artifact`;
  const kind = shape ?? inspection?.shape ?? artifact;
  const whatItIs =
    kind === undefined
      ? `${title}: no evidence names its format.`
      : `${title}: a ${kind}`;
  const missing = [
    ...(kind === undefined ? ["what it is"] : []),
    ...(does.length === 0 ? ["what it does"] : []),
    ...(works.length === 0 ? ["how it works"] : []),
  ];
  const gaps = [...digests.flatMap((digest) => digest.gaps), ...missing];
  if (unique.length > cited.length)
    gaps.push(
      `Draft cites ${cited.length} of ${unique.length} Evidence records. Use evidence_ids to select records from the bundle.`,
    );
  return {
    what_it_is: cap(whatItIs, TEXT_LIMIT),
    what_it_does: answer(does, NO_DOES),
    how_it_works: answer(works, NO_WORKS),
    sources: cited.map((record) => ({
      basis: record.confidence,
      reference: cap(`${record.operation}: ${record.predicate_type}`, 2000),
      evidence_id: record.evidence_id,
    })),
    gaps: gaps.map((gap) => cap(gap, GAP_LIMIT)),
  };
};
