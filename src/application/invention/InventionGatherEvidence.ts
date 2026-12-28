import { join } from "node:path";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  type DraftRecord,
  draftKnowledgeFromEvidence,
  evidenceDraftStatesNothing,
} from "../../domain/invention/inventionEvidenceDraft.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { err, ok, type Result } from "../../domain/result.js";
import {
  recordKnowledgeInWorkspace,
  type InventionBundleReader,
} from "./InventionEvidenceCheck.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { exploreTarget } from "./InventionTargetExploration.js";

/** The operation every gather refusal, probe call and bundle read is made under. */
export const GATHER_OPERATION = "gather_invention_knowledge";

/** Refuse a gather request at the field its caller must change. */
export const refuseGather = (
  path: readonly (string | number)[],
  userMessage: string,
): Result<never, AnalysisError> =>
  err<AnalysisError>(
    new AnalysisInputError(GATHER_OPERATION, { userMessage }, [
      { path, reason: "invalid_value" },
    ]),
  );

/** What a gather works in: the service context, the loaded ledger, the node's title and the bundle reader. */
export interface GatherEnvironment {
  readonly context: InventionServiceContext;
  readonly ledger: InventionLedger;
  readonly title: string;
  readonly signal: AbortSignal | undefined;
  readonly readBundle: InventionBundleReader;
}

/** The fields of a gather request that the evidence path reads. */
interface EvidenceGatherRequest {
  readonly workspace: string;
  readonly node_id: string;
  readonly apply: boolean;
  readonly depth?: number;
  readonly target?: string;
  readonly evidence_bundle?: string;
  readonly expected_revision?: number;
  readonly evidence_ids?: readonly string[];
  readonly operations?: readonly string[];
}

interface Sealed {
  readonly path: string;
  readonly failures: readonly string[];
}

/** Analyze the target with REA, with the file inspectors the request names, and seal its Evidence; returns the bundle path and probe failures. */
const sealTarget = async (
  context: InventionServiceContext,
  request: EvidenceGatherRequest & { readonly target: string },
  signal?: AbortSignal,
): Promise<Result<Sealed, AnalysisError>> => {
  const { analyzeTarget, writeEvidenceBundle } = context.probe;
  if (analyzeTarget === undefined || writeEvidenceBundle === undefined)
    return refuseGather(
      ["target"],
      `This server cannot analyze a target: the probe lacks ${[analyzeTarget ? "" : "analyzeTarget", writeEvidenceBundle ? "" : "writeEvidenceBundle"].filter(Boolean).join(" and ")}.`,
    );
  const { operations } = request;
  const analyzed = await exploreTarget(
    {
      context,
      analyze: analyzeTarget,
      ...(operations === undefined ? {} : { operations }),
    },
    request.target,
    request.depth ?? 0,
    signal,
  );
  if (!analyzed.ok) return analyzed;
  const path = join(
    request.workspace,
    ".ia",
    "evidence",
    `${request.node_id}.json`,
  );
  const written = await writeEvidenceBundle.call(
    context.probe,
    path,
    analyzed.value.records,
    GATHER_OPERATION,
  );
  return written.ok ? ok({ path, failures: analyzed.value.failures }) : written;
};

/** The records the request picks by `evidence_ids`, in the order of its list, each once; every record when it picks none. */
const chosenRecords = (
  records: readonly DraftRecord[],
  ids: readonly string[] | undefined,
  bundlePath: string,
): Result<readonly DraftRecord[], AnalysisError> => {
  if (ids === undefined) return ok(records);
  const byId = new Map(records.map((record) => [record.evidence_id, record]));
  const absent = [...ids.entries()].find(([, id]) => !byId.has(id));
  if (absent !== undefined)
    return refuseGather(
      ["evidence_ids", absent[0]],
      `Evidence ${absent[1]} is not in bundle ${bundlePath}. Export the bundle after the analysis that produced it.`,
    );
  return ok([...new Set(ids)].flatMap((id) => byId.get(id) ?? []));
};

const NO_RECORDS =
  "The evidence holds no records to cite; gather from another target or record knowledge by hand.";

/** The refusal of an apply whose records are cited but give the draft no fact: placeholders are not knowledge. With `picked` the records are the ones `evidence_ids` names, and other ids of the bundle may state more. */
const nothingStated = (bundlePath: string, picked: boolean): string => {
  const records = picked
    ? `The records that evidence_ids picks from ${bundlePath}`
    : `The records of ${bundlePath}`;
  const advice = picked ? "Pick other evidence_ids, or read" : "Read";
  return `${records} are cited but state nothing the draft can use, so nothing was recorded. ${advice} them and record the knowledge by hand with record_invention_knowledge, citing their evidence_id and this evidence_bundle; gather without apply to see the gaps.`;
};

/** Run REA's analysis (or read an exported bundle), draft what a node is, does and how it works from the chosen records with citations, and with `apply` record it. */
export const gatherFromEvidence = async (
  env: GatherEnvironment,
  request: EvidenceGatherRequest,
): Promise<Result<InventionResult, AnalysisError>> => {
  const { context, ledger, title, signal, readBundle } = env;
  const { workspace, node_id } = request;
  const sealed =
    request.target === undefined
      ? ok({ path: request.evidence_bundle ?? "", failures: [] })
      : await sealTarget(
          context,
          { ...request, target: request.target },
          signal,
        );
  if (!sealed.ok) return sealed;
  const { path, failures } = sealed.value;
  const bundle = await readBundle(path, signal, undefined, GATHER_OPERATION);
  if (!bundle.ok) return bundle;
  const chosen = chosenRecords(
    bundle.value.records.map((record): DraftRecord => {
      const subject = record.subject;
      if (subject && "identity" in subject) {
        const format = subject.identity.format;
        return { ...record, subject: format ? { format } : null };
      }
      return { ...record, subject };
    }),
    request.evidence_ids,
    path,
  );
  if (!chosen.ok) return chosen;
  const records = chosen.value;
  const { gaps: drafted, ...answers } = draftKnowledgeFromEvidence(
    records,
    title,
  );
  const gathered = {
    bundle: path,
    draft: answers,
    gaps: [...drafted, ...failures],
    records: records.length,
  };
  if (!request.apply) return ok({ ...projectInvention(ledger), gathered });
  if (records.length === 0) return refuseGather(["apply"], NO_RECORDS);
  if (evidenceDraftStatesNothing(answers))
    return refuseGather(
      ["apply"],
      nothingStated(path, request.evidence_ids !== undefined),
    );
  const recorded = await recordKnowledgeInWorkspace(
    context,
    {
      workspace,
      node_id,
      ...answers,
      evidence_bundle: path,
      ...(request.expected_revision === undefined
        ? {}
        : { expected_revision: request.expected_revision }),
    },
    readBundle,
  );
  return recorded.ok ? ok({ ...recorded.value, gathered }) : recorded;
};
