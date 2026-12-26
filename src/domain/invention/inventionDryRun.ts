import { inventionLedgerSchema } from "./inventionLedger.js";
import type { InventionLedger } from "./inventionLedger.js";
import { applyInventionCommand } from "./inventionMethod.js";
import type { InventionCommand } from "./inventionMethod.js";
import { inventionLedgerProblems } from "./inventionModel.js";

/** One command or final check that `apply` would refuse, and the node it names. */
export type DryRunRefusal = { node_id: string; reason: string };

const ROOT = "1";
const NODE_IN_PROBLEM = /^(?:Split node|Root node|Node) (\d+(?:\.\d+)*)\b/;

/** Schema issues use the second path segment under `nodes`, else the root. */
const schemaRefusals = (ledger: InventionLedger): DryRunRefusal[] => {
  const checked = inventionLedgerSchema.safeParse(ledger);
  if (checked.success) return [];
  return checked.error.issues.map((issue) => {
    const [head, second] = issue.path;
    return {
      node_id: head === "nodes" && second !== undefined ? String(second) : ROOT,
      reason: `ledger invalid at "${issue.path.join(".")}": ${issue.message}`,
    };
  });
};

/** Soundness problems name their node at the start of the text; otherwise the root. */
const soundnessRefusals = (ledger: InventionLedger): DryRunRefusal[] =>
  inventionLedgerProblems(ledger).map((reason) => ({
    node_id: NODE_IN_PROBLEM.exec(reason)?.[1] ?? ROOT,
    reason,
  }));

/**
 * Previews a command sequence without writing. A refused command is listed and
 * skipped; the rest still apply. The final ledger is then checked as a commit
 * would, and each schema or soundness issue is listed too. The returned ledger
 * holds every command that applied, even when the final check finds issues.
 */
export const dryRun = (
  ledger: InventionLedger,
  commands: readonly InventionCommand[],
): { ledger: InventionLedger; would_refuse: DryRunRefusal[] } => {
  let current = ledger;
  const would_refuse: DryRunRefusal[] = [];
  for (const command of commands) {
    const applied = applyInventionCommand(current, command);
    if (applied.ok) current = applied.value;
    else
      would_refuse.push({
        node_id: applied.error.node_id,
        reason: applied.error.message,
      });
  }
  const invalid = schemaRefusals(current);
  return {
    ledger: current,
    would_refuse: [
      ...would_refuse,
      ...invalid,
      ...(invalid.length === 0 ? soundnessRefusals(current) : []),
    ],
  };
};
