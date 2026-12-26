import { isDeepStrictEqual } from "node:util";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { withCriticSpend } from "../../domain/invention/inventionLeafReview.js";
import { replayInventionEvents } from "../../domain/invention/inventionEvents.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { z } from "zod";
import type { verifyInventionInputSchema } from "../../domain/invention/inventionMaintenanceRequests.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import {
  verificationOf,
  type InventionVerification,
} from "../../domain/invention/inventionVerifyReport.js";
import { verificationJunit } from "../../domain/invention/inventionJunit.js";
import {
  inventionStatuses,
  passingBuildId,
} from "../../domain/invention/inventionStatus.js";
import { inventionVerdict } from "../../domain/invention/inventionVerdict.js";
import { ok, type Result } from "../../domain/result.js";
import { changedBuildNodes } from "./InventionBuildChanges.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { runWholeSuite, wholeSuiteLimitation } from "./InventionWholeSuite.js";
import { unownedFiles } from "./InventionUnownedFiles.js";
import { completenessReport } from "./InventionCompletenessCritic.js";
import { journalCritic } from "./InventionRunJournal.js";
import { projectBudget } from "./InventionBudget.js";
import { messageOf } from "./InventionRunStart.js";
import { referenceLimitationsOf } from "./InventionReferences.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

type VerifyInventionInput = z.output<typeof verifyInventionInputSchema>;
type Replay = InventionVerification["replay"];

const replayOf = async (
  context: InventionServiceContext,
  ledger: InventionLedger,
  workspace: string,
  operation: string,
): Promise<Result<Replay, AnalysisError>> => {
  const { readEvents } = context.store;
  if (readEvents === undefined) return ok("absent");
  const events = await readEvents(workspace, operation);
  if (!events.ok) return events;
  if (events.value.length === 0) return ok("absent");
  const replayed = replayInventionEvents(events.value);
  return ok(
    replayed.ok && isDeepStrictEqual(replayed.value, ledger)
      ? "match"
      : "mismatch",
  );
};

/** Recheck after the optional suite and record the critic even when parsing its answer fails. */
const verifyCompleteness = async (
  context: InventionServiceContext,
  workspace: string,
  complete: boolean,
  signal?: AbortSignal,
) => {
  const operation = "verify_invention";
  const critic = await completenessReport(
    context,
    {
      workspace,
      complete,
      beforeRun: async () => {
        const budget = await projectBudget(context, workspace, operation);
        return budget.ok
          ? budget.value?.verdict.reason
          : messageOf(budget.error);
      },
      ...(signal !== undefined && { signal }),
    },
    operation,
  );
  const limitations = [
    ...critic.limitations,
    ...(await journalCritic(context, { workspace, operation }, critic)),
  ];
  return {
    ...critic.fields,
    ...withCriticSpend(false, critic.spend),
    ...(limitations.length > 0 && { limitations }),
  };
};

/** Check digests and replay. Only explicit options launch tests or a reviewer. */
export const verifyInWorkspace = async (
  context: InventionServiceContext,
  request: VerifyInventionInput,
  signal?: AbortSignal,
): Promise<Result<InventionResult, AnalysisError>> => {
  const operation = "verify_invention";
  const { workspace } = request;
  const loaded = await loadInventionLedger(context.store, workspace, operation);
  if (!loaded.ok) return loaded;
  const ledger = loaded.value;
  const modified = await changedBuildNodes(
    context.probe,
    workspace,
    ledger,
    Object.keys(ledger.nodes),
  );
  const stale = new Set(modified);
  const replay = await replayOf(context, ledger, workspace, operation);
  const verdict = inventionVerdict(ledger, inventionStatuses(ledger, stale));
  const unowned = await unownedFiles(
    context.probe,
    workspace,
    ledger,
    operation,
  );
  const checked = verificationOf({
    modified_nodes: modified,
    replay: replay.ok ? replay.value : "absent",
    verdict: verdict.kind,
  });
  // An unreadable log is a finding for CI, not a failed call.
  const warned = unowned.length === 0 ? {} : { unowned_files: [...unowned] };
  const checkedVerification = replay.ok
    ? { ...checked, ...warned }
    : {
        ...warned,
        ok: false,
        problems: [
          ...checked.problems,
          `The event log cannot be read: ${replay.error.userMessage ?? replay.error.message}`,
        ],
      };
  const suite = request.whole_suite
    ? await runWholeSuite(context, workspace, operation, signal)
    : undefined;
  const verification =
    suite === undefined || suite.passed
      ? checkedVerification
      : {
          ...checkedVerification,
          ok: false,
          problems: [
            ...checkedVerification.problems,
            wholeSuiteLimitation(suite),
          ],
        };
  const junit =
    request.report === "junit"
      ? {
          junit: verificationJunit(
            ledger.name,
            {
              ...verification,
              built_nodes: Object.values(ledger.nodes)
                .filter((node) => passingBuildId(node) !== null)
                .map((node) => node.node_id),
            },
            modified,
            replay.ok ? replay.value : "absent",
          ),
        }
      : {};
  const critic = request.completeness
    ? await verifyCompleteness(
        context,
        workspace,
        verdict.kind === "complete",
        signal,
      )
    : {};
  return ok({
    ...projectInvention(ledger, { stale }),
    ...(await referenceLimitationsOf(context, workspace, ledger, operation)),
    ...critic,
    verification,
    ...(suite !== undefined && { whole_suite: suite }),
    ...junit,
  });
};
