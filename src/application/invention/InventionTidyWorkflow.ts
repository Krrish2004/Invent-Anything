import type { z } from "zod";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { tidyInventionTreeInputSchema } from "../../domain/invention/inventionMaintenanceRequests.js";
import { dryRun } from "../../domain/invention/inventionDryRun.js";
import { applyInventionCommand } from "../../domain/invention/inventionMethod.js";
import type { InventionCommand } from "../../domain/invention/inventionMethod.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { glueFreeSplits } from "../../domain/invention/inventionTidy.js";
import { err, ok, type Result } from "../../domain/result.js";
import {
  checkRevision,
  commitCommands,
  scopeOf,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import {
  exclusive,
  loadInventionLedger,
  violationError,
} from "./InventionServiceSupport.js";

const OPERATION = "tidy_invention_tree";

type Request = z.output<typeof tidyInventionTreeInputSchema>;
type Outcome = Promise<Result<InventionResult, AnalysisError>>;

const switchTo = (id: string): InventionCommand => ({
  kind: "decide",
  node_id: id,
  decision: { kind: "integration", integration: "none" },
});

/** Preview or apply the switch of every glue-free split to `integration: "none"`, one decide command each. */
export const tidyInWorkspace = (
  context: InventionServiceContext,
  request: Request,
): Outcome => {
  const scope = scopeOf(OPERATION, request);
  return exclusive(context.store, context.queue, scope, async () => {
    const loaded = await loadInventionLedger(
      context.store,
      scope.workspace,
      OPERATION,
    );
    if (!loaded.ok) return loaded;
    const tidied = glueFreeSplits(loaded.value);
    if (!request.apply)
      return ok({
        ...projectInvention(loaded.value),
        tidied,
        would_refuse: dryRun(loaded.value, tidied.map(switchTo)).would_refuse,
      });
    const fresh = checkRevision(scope, loaded.value);
    if (!fresh.ok) return fresh;
    const commands = tidied.map(switchTo);
    let ledger = loaded.value;
    for (const command of commands) {
      const next = applyInventionCommand(ledger, command);
      if (!next.ok) return err(violationError(OPERATION, next.error));
      ledger = next.value;
    }
    if (commands.length === 0)
      return ok({ ...projectInvention(ledger), tidied });
    const committed = await commitCommands(context, scope, ledger, commands);
    return committed.ok ? ok({ ...committed.value, tidied }) : committed;
  });
};
