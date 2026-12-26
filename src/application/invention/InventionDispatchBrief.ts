import { bootExpectPath } from "../../domain/invention/inventionBootTestCommand.js";
import {
  expectedTestPath,
  inventionBuilderBrief,
} from "../../domain/invention/inventionBuilderBrief.js";
import { corpusTestRule } from "../../domain/invention/inventionCompilerBuilderConventions.js";
import { kernelBriefFactsOf } from "../../domain/invention/inventionKernelConventions.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionViolation } from "../../domain/invention/inventionModel.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { ok, type Result } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

const OPERATION = "dispatch_invention";

/**
 * The brief section that tells the builder to write the failing tests first. A kernel boot test is
 * two files, so it is named with its expect file.
 */
export const testFirstSection = (
  files: readonly string[],
  testCommand?: readonly string[],
): string => {
  if (corpusTestRule(testCommand) !== undefined)
    return "## Write the tests first\n\nPrepare the planned corpus files and run the node's test command. Confirm it fails for the missing implementation.";
  const test = expectedTestPath(files);
  const expect = bootExpectPath(test);
  const first =
    expect === undefined
      ? `Write ${test} first, from the interface and test plan above. It must fail before the implementation exists.`
      : `Write ${test} and ${expect} first, from the interface and test plan above. The boot test must fail before the implementation exists.`;
  return `## Write the tests first\n\n${first}`;
};

/**
 * The brief a dispatched builder gets for one leaf: the builder brief, with the kernel conventions
 * when the workspace is a kernel workspace, and with the test-first section in front when the leaf
 * has no tests yet.
 */
export const dispatchBrief = async (
  context: InventionServiceContext,
  ledger: InventionLedger,
  job: { readonly workspace: string; readonly node_id: string },
  plan: { readonly files: readonly string[]; readonly testFirst: boolean },
): Promise<Result<string, InventionViolation>> => {
  const facts = await context.probe.runnerFacts?.(job.workspace, OPERATION);
  const kernelBrief =
    facts?.ok === true ? kernelBriefFactsOf(facts.value.files) : undefined;
  const brief = inventionBuilderBrief(
    ledger,
    inventionStatuses(ledger),
    job.node_id,
    kernelBrief === undefined ? {} : { kernelBrief },
  );
  if (!brief.ok || !plan.testFirst) return brief;
  const decision = ledger.nodes[job.node_id]?.decision;
  const command =
    decision?.kind === "buildable" ? decision.test_command : undefined;
  return ok(`${testFirstSection(plan.files, command)}\n\n${brief.value}`);
};
