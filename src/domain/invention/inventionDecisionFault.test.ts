import { describe, expect, it } from "vitest";

import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../analysisErrorCore.js";
import { isDecisionFault, testNotRunIssue } from "./inventionDecisionFault.js";

const refusal = (observed: Record<string, string>) =>
  new AnalysisInputError("submit_invention_build", {}, [
    { path: [], reason: "invalid_value", observed },
  ]);

describe("isDecisionFault", () => {
  it("is true when the leaf's test command did not run", () => {
    expect(
      isDecisionFault(
        new AnalysisInputError("submit_invention_build", {}, [testNotRunIssue]),
      ),
    ).toBe(true);
  });

  it("is true for imports the planner placed wrongly: undeclared or built later", () => {
    expect(isDecisionFault(refusal({ rule: "undeclared_dependency" }))).toBe(
      true,
    );
    expect(isDecisionFault(refusal({ rule: "tree_order" }))).toBe(true);
  });

  it("is true for a leaf that plans only tests and so has no source file", () => {
    expect(isDecisionFault(refusal({ rule: "no_source_files" }))).toBe(true);
    expect(isDecisionFault(refusal({ rule: "files_required" }))).toBe(false);
  });

  it("is false for other refusals and other errors", () => {
    expect(isDecisionFault(refusal({ rule: "stale_revision" }))).toBe(false);
    expect(isDecisionFault(refusal({}))).toBe(false);
    expect(
      isDecisionFault(new AnalysisInputError("submit_invention_build")),
    ).toBe(false);
    expect(isDecisionFault(new AnalysisCancelledError("x"))).toBe(false);
  });
});
