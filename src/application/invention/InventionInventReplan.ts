import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { ok, type Result } from "../../domain/result.js";
import { rememberSuperseded } from "./InventionInventSweep.js";
import { stopsCall } from "./InventionDispatchTypes.js";
import { messageOf } from "./InventionRunStart.js";
import {
  changeInWorkspace,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";

const OPERATION = "invent";

/** How many times invent reopens and replans one node whose build failed. */
export const MAX_REPLANS = 2;

type Dispatched = NonNullable<InventionResult["dispatched"]>;

/** Why each reopened node's last decision failed, and how often invent replanned each node. */
export interface Replans {
  readonly previous: Map<string, string>;
  readonly counts: Map<string, number>;
  /** Files present when invent began; superseded files are removed only when absent from it. */
  baseline?: ReadonlySet<string> | undefined;
  /** File digests from the failed build, until its replacement decision is swept. */
  superseded?: ReadonlyMap<string, ReadonlyMap<string, string>>;
  /** Superseded files IA removed. */
  removed?: string[];
}

/** What reopening did: nodes reopened, and why IA could not reopen others. */
export interface Reopened {
  readonly reopened: number;
  readonly refused: ReadonlyMap<string, string>;
}

/** The last outcome per node, in dispatch order, keeping only nodes that still failed. */
const lastFailures = (entries: Dispatched): Dispatched => {
  const last = new Map(entries.map((entry) => [entry.node_id, entry]));
  return [...last.values()].filter(
    (entry) => !entry.passed && !stopsCall(entry),
  );
};

/**
 * Reopen each node the planner decided whose build failed in `entries`, at
 * most MAX_REPLANS times per node, and remember why, so the next round's
 * planner brief says what failed. A node others depend on cannot reopen; its
 * refusal is returned, not hidden.
 */
export const reopenFailed = async (
  context: InventionServiceContext,
  workspace: string,
  entries: Dispatched,
  scope: { readonly planned: ReadonlySet<string>; readonly replans: Replans },
): Promise<Result<Reopened, AnalysisError>> => {
  const { planned, replans } = scope;
  const refused = new Map<string, string>();
  let reopened = 0;
  for (const entry of lastFailures(entries)) {
    const count = replans.counts.get(entry.node_id) ?? 0;
    if (!planned.has(entry.node_id) || count >= MAX_REPLANS) continue;
    await rememberSuperseded(context, workspace, replans, entry);
    const changed = await changeInWorkspace(
      context,
      { operation: OPERATION, workspace },
      { kind: "decide", node_id: entry.node_id, decision: { kind: "reopen" } },
    );
    if (!changed.ok) {
      refused.set(entry.node_id, messageOf(changed.error));
      continue;
    }
    replans.counts.set(entry.node_id, count + 1);
    replans.previous.set(
      entry.node_id,
      entry.reason ?? "The build failed and gave no reason.",
    );
    reopened += 1;
  }
  return ok({ reopened, refused });
};
