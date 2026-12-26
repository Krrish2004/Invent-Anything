import { describe, expect, it } from "vitest";

import {
  extendInventionTreeInputSchema,
  reverifyInventionInputSchema,
  verifyInventionInputSchema,
} from "../../domain/invention/inventionMaintenanceRequests.js";
import { surveyInventionTestsInputSchema } from "../../domain/invention/inventionSurveyRequests.js";
import {
  EXTEND_INVENTION_TREE_TEXT,
  REVERIFY_INVENTION_TEXT,
  SURVEY_INVENTION_TESTS_TEXT,
  VERIFY_INVENTION_TEXT,
} from "./inventionMaintenanceToolTexts.js";

const cases = [
  [EXTEND_INVENTION_TREE_TEXT, extendInventionTreeInputSchema],
  [REVERIFY_INVENTION_TEXT, reverifyInventionInputSchema],
  [SURVEY_INVENTION_TESTS_TEXT, surveyInventionTestsInputSchema],
  [VERIFY_INVENTION_TEXT, verifyInventionInputSchema],
] as const;

describe("maintenance tool texts", () => {
  describe.each(cases)("shared rules", (text, schema) => {
    it("has a description, valid titled examples, next and ready_to_build", () => {
      expect(text.description.trim()).not.toBe("");
      expect(text.description).toContain("ready_to_build");
      for (const example of text.examples) {
        expect(example.title.trim()).not.toBe("");
        expect(schema.safeParse(example.input).success).toBe(true);
      }
    });
  });

  it("explains extend placement, preview vs apply and its refusals", () => {
    const { description, examples } = EXTEND_INVENTION_TREE_TEXT;
    for (const word of [
      "after",
      "before",
      "binary",
      "apply: true",
      "placements",
      "tree_order",
      "insert event",
      "file_owned_elsewhere",
      "not_insertable",
      "depth_limit",
    ])
      expect(description).toContain(word);
    const applies = examples.map(
      (example) => extendInventionTreeInputSchema.parse(example.input).apply,
    );
    expect(applies).toEqual([false, true]);
  });

  it("states the real reverify limit and timeout defaults", () => {
    const real = reverifyInventionInputSchema.parse({ workspace: "/w" });
    const { description } = REVERIFY_INVENTION_TEXT;
    expect(description).toContain(`default ${real.limit}`);
    expect(description).toContain(`default ${real.timeout_ms}`);
    for (const word of [
      "stale",
      "limitations",
      "require_red",
      "nonzero exit code against empty stubs",
      "earliest",
    ])
      expect(description).toContain(word);
  });

  it("states the real survey defaults and the isolate option", () => {
    const real = surveyInventionTestsInputSchema.parse({ workspace: "/w" });
    const { description } = SURVEY_INVENTION_TESTS_TEXT;
    expect(description).toContain(`default ${real.max_mutants}`);
    expect(description).toContain(`default ${real.min_score}`);
    for (const word of ["isolate: true", "briefs", "weak", "node_ids"])
      expect(description).toContain(word);
  });

  it("documents optional verification work and the CLI exit status", () => {
    const { description } = VERIFY_INVENTION_TEXT;
    for (const word of [
      "without running any tests",
      "`whole_suite: true`",
      "`completeness: true`",
      "`limitations`",
      "critic-map.md",
      "extend_invention_tree",
      "non-zero",
      "verification",
    ])
      expect(description).toContain(word);
  });
});

describe("v5 maintenance text", () => {
  it("documents reverify concurrency and include_unbuilt with real bounds", () => {
    const { description } = REVERIFY_INVENTION_TEXT;
    expect(description).toContain("`concurrency` (1 to 8)");
    expect(description).toContain("include_unbuilt: true");
    expect(description).toContain("keep_going: true");
    expect(
      reverifyInventionInputSchema.safeParse({
        workspace: "/w",
        concurrency: 9,
      }).success,
    ).toBe(false);
    const parallel = REVERIFY_INVENTION_TEXT.examples
      .map((example) => reverifyInventionInputSchema.parse(example.input))
      .find((input) => input.include_unbuilt);
    expect(parallel?.concurrency).toBeGreaterThan(1);
  });

  it("documents survey ignore, the new operators and verify junit", () => {
    for (const word of ["`ignore`", "removed call statement", "negated"])
      expect(SURVEY_INVENTION_TESTS_TEXT.description).toContain(word);
    expect(VERIFY_INVENTION_TEXT.description).toContain('report: "junit"');
    const junit = VERIFY_INVENTION_TEXT.examples
      .map((example) => verifyInventionInputSchema.parse(example.input))
      .find((input) => input.report === "junit");
    expect(junit).toBeDefined();
  });
});

describe("maintenance examples demonstrate what their titles say", () => {
  const input = (
    text: { examples: readonly { title: string; input: unknown }[] },
    title: string,
  ) =>
    text.examples.find((example) => example.title.startsWith(title))
      ?.input as Record<string, unknown>;

  it("rebuilds at most five nodes, each proven red, under a shorter timeout", () => {
    const parsed = reverifyInventionInputSchema.parse(
      input(REVERIFY_INVENTION_TEXT, "Rebuild at most five"),
    );
    expect(parsed.limit).toBe(5);
    expect(parsed.require_red).toBe(true);
    expect(parsed.timeout_ms).toBe(120_000);
    expect(parsed.timeout_ms).toBeLessThan(
      reverifyInventionInputSchema.parse({ workspace: "/w" }).timeout_ms,
    );
  });

  it("surveys in an isolated copy, and stricter means above the defaults", () => {
    expect(
      surveyInventionTestsInputSchema.parse(
        input(SURVEY_INVENTION_TESTS_TEXT, "Survey every built leaf"),
      ).isolate,
    ).toBe(true);
    const strict = surveyInventionTestsInputSchema.parse(
      input(SURVEY_INVENTION_TESTS_TEXT, "Survey two nodes"),
    );
    const defaults = surveyInventionTestsInputSchema.parse({ workspace: "/w" });
    expect(strict.node_ids).toEqual(["1.1", "1.2"]);
    expect(strict.min_score).toBeGreaterThan(defaults.min_score);
    expect(strict.max_mutants).toBe(10);
    expect(strict.max_mutants).toBeGreaterThan(defaults.max_mutants);
  });

  it("documents the survey's unmutated baseline run", () => {
    expect(SURVEY_INVENTION_TESTS_TEXT.description).toContain(
      "on the unmodified files",
    );
    expect(SURVEY_INVENTION_TESTS_TEXT.description).toContain(
      "count every mutant as killed",
    );
  });
});
