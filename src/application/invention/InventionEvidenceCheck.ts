import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionKnowledge } from "../../domain/invention/inventionLedger.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { err, ok } from "../../domain/result.js";
import type { Result } from "../../domain/result.js";
import { readImmutableEvidenceBundle } from "../EvidenceBundleFiles.js";
import {
  changeInWorkspace,
  scopeOf,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";

const OPERATION = "record_invention_knowledge";

/** Reads an exported REA evidence bundle; the default is REA's authenticated reader. */
export type InventionBundleReader = (
  path: string,
  signal?: AbortSignal,
  resources?: undefined,
  operation?: string,
) => ReturnType<typeof readImmutableEvidenceBundle>;

const refuse = (path: (string | number)[], userMessage: string) =>
  err<AnalysisError>(
    new AnalysisInputError(OPERATION, { userMessage }, [
      { path, reason: "invalid_value" },
    ]),
  );

/** Every cited evidence_id must exist in the named exported REA evidence bundle. */
export const checkKnowledgeEvidence = async (
  request: {
    readonly sources: InventionKnowledge["sources"];
    readonly evidence_bundle?: string;
  },
  readBundle: InventionBundleReader = readImmutableEvidenceBundle,
  signal?: AbortSignal,
): Promise<Result<null, AnalysisError>> => {
  const cited = request.sources.flatMap((source, index) =>
    source.evidence_id === undefined ? [] : [{ id: source.evidence_id, index }],
  );
  if (cited.length === 0) return ok(null);
  const bundlePath = request.evidence_bundle;
  if (bundlePath === undefined)
    return refuse(
      ["evidence_bundle"],
      "Sources cite evidence_id, so evidence_bundle must name the exported REA evidence bundle that contains them.",
    );
  const bundle = await readBundle(bundlePath, signal, undefined, OPERATION);
  if (!bundle.ok) return bundle;
  const present = new Set(
    bundle.value.records.map((record) => record.evidence_id),
  );
  const missing = cited.find(({ id }) => !present.has(id));
  return missing === undefined
    ? ok(null)
    : refuse(
        ["sources", missing.index, "evidence_id"],
        `Evidence ${missing.id} is not in bundle ${bundlePath}. Export the bundle after the analysis that produced it.`,
      );
};

/** Check cited evidence, then record a node's knowledge: what it is, what it does and how it works. */
export const recordKnowledgeInWorkspace = async (
  context: InventionServiceContext,
  request: {
    readonly workspace: string;
    readonly node_id: string;
    readonly expected_revision?: number;
    readonly what_it_is: string;
    readonly what_it_does: string;
    readonly how_it_works?: string;
    readonly sources: InventionKnowledge["sources"];
    readonly evidence_bundle?: string;
  },
  readBundle: InventionBundleReader = readImmutableEvidenceBundle,
): Promise<Result<InventionResult, AnalysisError>> => {
  const evidence = await checkKnowledgeEvidence(request, readBundle);
  if (!evidence.ok) return evidence;
  const { node_id, what_it_is, what_it_does, how_it_works, sources } = request;
  const knowledge = {
    what_it_is,
    what_it_does,
    sources,
    ...(how_it_works === undefined ? {} : { how_it_works }),
  };
  return changeInWorkspace(context, scopeOf(OPERATION, request), {
    kind: "record_knowledge",
    node_id,
    knowledge,
  });
};
