import type { z } from "zod";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { gatherInventionKnowledgeInputSchema } from "../../domain/invention/inventionAgentRequests.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { draftKnowledgeFromSource } from "../../domain/invention/inventionSourceDraft.js";
import { findNode } from "../../domain/invention/inventionModel.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { err, ok, type Result } from "../../domain/result.js";
import { readImmutableEvidenceBundle } from "../EvidenceBundleFiles.js";
import {
  GATHER_OPERATION as OPERATION,
  gatherFromEvidence,
  refuseGather,
  type GatherEnvironment,
} from "./InventionGatherEvidence.js";
import { gatherFromHeader } from "./InventionGatherHeader.js";
import {
  priorArtForNode,
  wantsOnlyPriorArt,
} from "./InventionGatherPriorArt.js";
import { upstreamOf } from "./InventionGatherUpstream.js";
import {
  recordKnowledgeInWorkspace,
  type InventionBundleReader,
} from "./InventionEvidenceCheck.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  loadInventionLedger,
  violationError,
} from "./InventionServiceSupport.js";

type Request = z.output<typeof gatherInventionKnowledgeInputSchema>;
type Outcome = Promise<Result<InventionResult, AnalysisError>>;

/** Draft a node's knowledge from workspace source files, with no evidence bundle. */
const gatherFromSource = async (
  context: InventionServiceContext,
  request: Request & { readonly source: string },
  ledger: InventionLedger,
  title: string,
): Outcome => {
  const { workspace, node_id } = request;
  const { describeSource } = context.probe;
  if (describeSource === undefined)
    return refuseGather(
      ["source"],
      "This server cannot read source: the probe lacks describeSource.",
    );
  const described = await describeSource.call(
    context.probe,
    workspace,
    [request.source],
    OPERATION,
  );
  if (!described.ok) return described;
  const files = described.value;
  const upstream = upstreamOf(
    ledger,
    node_id,
    files.flatMap((file) => file.imports),
  );
  const { gaps, ...answers } = draftKnowledgeFromSource(files, title, upstream);
  const gathered = { draft: answers, gaps, records: files.length };
  if (!request.apply) return ok({ ...projectInvention(ledger), gathered });
  if (files.length === 0)
    return refuseGather(
      ["apply"],
      "The source holds no files to describe; gather from another source or record knowledge by hand.",
    );
  const recorded = await recordKnowledgeInWorkspace(context, {
    workspace,
    node_id,
    ...answers,
    ...(request.expected_revision === undefined
      ? {}
      : { expected_revision: request.expected_revision }),
  });
  return recorded.ok ? ok({ ...recorded.value, gathered }) : recorded;
};

/** Draft a node's knowledge from the one input the request names: a C header, workspace source, or REA evidence of a target or an exported bundle. */
const gatherKnowledge = async (
  env: GatherEnvironment,
  request: Request,
): Outcome => {
  const { context, ledger, title } = env;
  if (request.header !== undefined)
    return gatherFromHeader(
      context,
      { ...request, header: request.header },
      ledger,
      title,
    );
  if (request.source !== undefined)
    return gatherFromSource(
      context,
      { ...request, source: request.source },
      ledger,
      title,
    );
  return gatherFromEvidence(env, request);
};

/** Gather knowledge for a node, and with `prior_art` also list existing software that may do its job. */
export const gatherInWorkspace = async (
  context: InventionServiceContext,
  request: Request,
  signal?: AbortSignal,
  readBundle: InventionBundleReader = readImmutableEvidenceBundle,
): Outcome => {
  const { workspace, node_id } = request;
  const ledger = await loadInventionLedger(context.store, workspace, OPERATION);
  if (!ledger.ok) return ledger;
  const node = findNode(ledger.value, node_id);
  if (!node.ok) return err(violationError(OPERATION, node.error));
  const prior = request.prior_art
    ? await priorArtForNode(context, workspace, node.value, OPERATION)
    : undefined;
  if (prior !== undefined && !prior.ok) return prior;
  if (prior !== undefined && wantsOnlyPriorArt(request))
    return ok({
      ...projectInvention(ledger.value),
      prior_art: [...prior.value],
    });
  const gathered = await gatherKnowledge(
    {
      context,
      ledger: ledger.value,
      title: node.value.title,
      signal,
      readBundle,
    },
    request,
  );
  return prior === undefined || !gathered.ok
    ? gathered
    : ok({ ...gathered.value, prior_art: [...prior.value] });
};
