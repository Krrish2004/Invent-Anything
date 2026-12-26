import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { preOrder } from "../../domain/invention/inventionTreeShape.js";
import { err, ok, type Result } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import { newColocatedTests } from "./InventionColocatedTests.js";

/** The note for a `changed_since` that selected no leaf; an ordinary result, not invalid input. */
export const noChangedLeavesNote = (ref: string): string =>
  `No leaf's files changed since ${ref}.`;

const filesOf = (ledger: InventionLedger, id: string): string[] => {
  const build = ledger.nodes[id]?.build;
  if (build === null || build === undefined) return [];
  return [...build.files, ...build.test_files].map((file) => file.path);
};

/** Ids, in tree order, of the nodes whose recorded build or test files changed since `ref`. */
export const changedLeafIds = async (
  probe: Pick<InventionBuildProbe, "changedSince" | "listTests">,
  ledger: InventionLedger,
  ask: {
    readonly workspace: string;
    readonly ref: string;
    readonly operation: string;
  },
): Promise<Result<readonly string[], AnalysisError>> => {
  if (probe.changedSince === undefined)
    return err(
      new AnalysisInputError(
        ask.operation,
        {
          userMessage: "This server cannot list files changed since a git ref.",
        },
        [{ path: ["changed_since"], reason: "invalid_value" }],
      ),
    );
  const changed = await probe.changedSince(
    ask.workspace,
    ask.ref,
    ask.operation,
  );
  if (!changed.ok) return changed;
  const files = new Set(changed.value);
  // A new colocated test the leaf does not list yet counts when it is new since the ref.
  const added = await newColocatedTests(probe, ask.workspace, ledger);
  return ok(
    preOrder(ledger.nodes).filter(
      (id) =>
        filesOf(ledger, id).some((path) => files.has(path)) ||
        (added.get(id) ?? []).some((path) => files.has(path)),
    ),
  );
};
