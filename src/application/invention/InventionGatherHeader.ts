import { relative, sep } from "node:path";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { extractCHeader } from "../../domain/invention/inventionCHeader.js";
import { draftKnowledgeFromHeader } from "../../domain/invention/inventionHeaderDraft.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { isPathWithinRoot } from "../../domain/localPath.js";
import { err, ok, type Result } from "../../domain/result.js";
import { recordKnowledgeInWorkspace } from "./InventionEvidenceCheck.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

const OPERATION = "gather_invention_knowledge";

/** A gather request whose source is a C header. */
export interface HeaderGatherRequest {
  readonly workspace: string;
  readonly node_id: string;
  /** The absolute path of the header, inside the workspace or outside it. */
  readonly header: string;
  /** The definitions to keep: identifiers, or a prefix followed by `*`. Without names every definition is kept. */
  readonly names?: readonly string[];
  readonly apply: boolean;
  readonly expected_revision?: number;
}

const refuse = (path: string, userMessage: string) =>
  err<AnalysisError>(
    new AnalysisInputError(OPERATION, { userMessage }, [
      { path: [path], reason: "invalid_value" },
    ]),
  );

/**
 * How a header is cited. One inside the workspace is named by its path from the workspace root,
 * with forward slashes, so that a pinned copy reads `refs/virtio_gpu.h`; any other by its absolute
 * path. `real` is the path after symlinks, and the workspace is compared as the caller gave it.
 */
const citedPath = (workspace: string, real: string): string => {
  const inside = relative(workspace, real);
  return inside !== "" && isPathWithinRoot(workspace, real)
    ? inside.split(sep).join("/")
    : real;
};

/**
 * Draft a node's knowledge from a C header that IA reads itself, inside the workspace or outside
 * it: the selected `#define` lines, enum values and structure layouts as the header writes them,
 * cited as observed with the header's path and sha256. With `apply` the draft is recorded. A
 * header gather writes no file and seals no bundle.
 */
export const gatherFromHeader = async (
  context: InventionServiceContext,
  request: HeaderGatherRequest,
  ledger: InventionLedger,
  title: string,
): Promise<Result<InventionResult, AnalysisError>> => {
  const { workspace, node_id, names } = request;
  const { readReference } = context.probe;
  if (readReference === undefined)
    return refuse(
      "header",
      "This server cannot read a header: the probe lacks readReference.",
    );
  const read = await readReference.call(
    context.probe,
    request.header,
    OPERATION,
  );
  if (!read.ok) return read;
  const { path, sha256, bytes, text } = read.value;
  const { gaps, stated, ...answers } = draftKnowledgeFromHeader({
    title,
    header: { path: citedPath(workspace, path), sha256, bytes },
    facts: extractCHeader(text),
    ...(names === undefined ? {} : { names }),
  });
  const gathered = { draft: answers, gaps, records: stated };
  if (!request.apply) return ok({ ...projectInvention(ledger), gathered });
  if (stated === 0)
    return refuse(
      "apply",
      "The draft states no definition of the header: none was selected, or none fits; gather with other names or record knowledge by hand.",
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
