import { AnalysisInputError } from "../analysisErrorCore.js";
import type { AnalysisError } from "../analysisErrorBase.js";

/** The `observed.fault` a refusal carries when the leaf's test command could not be spawned or run. */
export const TEST_NOT_RUN = "test_command_did_not_run";

/**
 * Rules whose refusal is the planner's decision at fault, not the builder's work: an import of a
 * leaf that is not upstream, a file planned for a leaf built later, or a leaf that plans only tests.
 */
const DECISION_RULES: ReadonlySet<string> = new Set([
  "undeclared_dependency",
  "tree_order",
  "no_source_files",
]);

/** The input issue that marks a refusal as "the test command did not run". */
export const testNotRunIssue = {
  path: ["test_command"],
  reason: "invalid_value",
  observed: { fault: TEST_NOT_RUN },
} as const;

/**
 * True when a build refusal is a decision fault: the leaf's test command could not run, or a file
 * imports a leaf that is not upstream. Another builder attempt cannot fix either. Read from the
 * structured issues, never from the English text.
 */
export const isDecisionFault = (error: AnalysisError): boolean =>
  error instanceof AnalysisInputError &&
  error.issues.some((issue) => {
    const seen = issue.observed;
    if (seen === undefined || seen === null || typeof seen !== "object")
      return false;
    const { rule, fault } = seen as { rule?: unknown; fault?: unknown };
    return (
      fault === TEST_NOT_RUN ||
      (typeof rule === "string" && DECISION_RULES.has(rule))
    );
  });
