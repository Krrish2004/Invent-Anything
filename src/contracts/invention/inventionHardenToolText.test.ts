import { describe, expect, it } from "vitest";

import { hardenInventionInputSchema } from "../../domain/invention/inventionHardenRequests.js";
import { HARDEN_INVENTION_TEXT } from "./inventionHardenToolText.js";

describe("harden_invention tool text", () => {
  it("has valid titled examples, and the first hardens every leaf", () => {
    for (const example of HARDEN_INVENTION_TEXT.examples) {
      expect(example.title.trim()).not.toBe("");
      expect(
        hardenInventionInputSchema.safeParse(example.input).success,
        example.title,
      ).toBe(true);
    }
    const first = HARDEN_INVENTION_TEXT.examples[0];
    expect(hardenInventionInputSchema.parse(first?.input)).toMatchObject({
      resume: true,
      max_rounds: 4,
    });
  });

  it("documents the loop, the tests-only rule and the stops", () => {
    for (const word of [
      "survey_invention_tests",
      "one leaf at a time",
      "test files",
      "restores",
      "removes only new tests attributable to that leaf",
      "only when a test file changed and the strengthened tests pass",
      "Unattributed new files stop work on that leaf",
      "leaves them in place and names them in `reason`",
      "preserves other nodes' claims",
      "reports later edits",
      "reverify_invention",
      "two rounds in a row",
      "`max_rounds`",
      "`max_usd`",
      "a round without progress",
      "cannot start",
      "`dry`",
      "`round_limit`",
      "`budget`",
      "`no_progress`",
      "`not_started`",
      "`cancelled`",
    ])
      expect(HARDEN_INVENTION_TEXT.description).toContain(word);
  });

  it("leaves equivalent mutants to the caller and resumes through the journal", () => {
    for (const word of [
      "equivalent",
      "`ignore`",
      "never ignores one by itself",
      ".ia/survey.jsonl",
      "`resume: false`",
    ])
      expect(HARDEN_INVENTION_TEXT.description).toContain(word);
  });

  it("states the builder config, the safety and the result fields", () => {
    for (const word of [
      "`builder`",
      ".ia/config.json",
      "refused without one",
      "not a sandbox",
      "user's permissions",
      "Do not edit the workspace while the tool runs",
      "`--progress`",
      "`harden.rounds`",
      "`still_weak`",
      "`harden.stopped`",
      "`harden.survivors`",
      "`harden.leaves`",
      "`briefs`",
      "`spend`",
      "`limitations`",
    ])
      expect(HARDEN_INVENTION_TEXT.description).toContain(word);
  });

  it("shows every leaf, the leaves changed since a ref within a budget, and two named leaves", () => {
    const [all, changed, named] = HARDEN_INVENTION_TEXT.examples.map(
      (e) => e.input as Record<string, unknown>,
    );
    expect(HARDEN_INVENTION_TEXT.examples).toHaveLength(3);
    expect(all).toEqual({ workspace: "/work/ia-demo" });
    expect(changed).toEqual({
      workspace: "/work/ia-demo",
      changed_since: "HEAD~1",
      max_usd: 2,
    });
    const parsed = hardenInventionInputSchema.parse(named);
    expect(parsed.node_ids).toEqual(["1.1", "1.2"]);
    expect(parsed.ignore).toHaveLength(1);
  });
});
