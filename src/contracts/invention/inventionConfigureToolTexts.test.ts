import { describe, expect, it } from "vitest";

import {
  configureInventionInputSchema,
  tidyInventionTreeInputSchema,
} from "../../domain/invention/inventionMaintenanceRequests.js";
import {
  CONFIGURE_INVENTION_TEXT,
  TIDY_INVENTION_TREE_TEXT,
} from "./inventionConfigureToolTexts.js";

const configured = (title: string) =>
  configureInventionInputSchema.parse(
    CONFIGURE_INVENTION_TEXT.examples.find((e) => e.title.startsWith(title))
      ?.input,
  );
const tidied = (title: string) =>
  tidyInventionTreeInputSchema.parse(
    TIDY_INVENTION_TREE_TEXT.examples.find((e) => e.title.startsWith(title))
      ?.input,
  );

describe("configure and tidy tool texts", () => {
  it("has valid titled examples", () => {
    for (const [text, schema] of [
      [CONFIGURE_INVENTION_TEXT, configureInventionInputSchema],
      [TIDY_INVENTION_TREE_TEXT, tidyInventionTreeInputSchema],
    ] as const) {
      expect(text.description.trim()).not.toBe("");
      for (const example of text.examples) {
        expect(example.title.trim()).not.toBe("");
        expect(schema.safeParse(example.input).success).toBe(true);
      }
    }
  });

  it("explains detection, precedence, preview and working without a ledger", () => {
    for (const word of [
      "`test_runner`",
      "`exclusive`",
      "one at a time",
      "wins",
      "detect: true",
      "npx vitest run",
      "npx jest",
      "npm test --",
      "python -m pytest",
      "go test",
      "cargo test",
      "apply: true",
      ".ia/config.json",
      "needs no ledger",
      "`reasons`",
    ])
      expect(CONFIGURE_INVENTION_TEXT.description).toContain(word);
  });

  it("documents the reviewer preset and review controls", () => {
    for (const word of [
      "`reviewer` (",
      "ia invention-reviewer",
      "`lenses`",
      "`min_loc`",
      "`max_depth`",
      "`completeness`",
    ])
      expect(CONFIGURE_INVENTION_TEXT.description).toContain(word);
  });

  it("demonstrates preview, apply and an explicit runner", () => {
    const real = configureInventionInputSchema.parse({ workspace: "/w" });
    expect(real.apply).toBe(false);
    expect(real.detect).toBe(false);
    const preview = configured("Preview");
    expect(preview.detect).toBe(true);
    expect(preview.apply).toBe(false);
    expect(configured("Write the detected").apply).toBe(true);
    const explicit = configured("Write an explicit");
    expect(explicit.detect).toBe(true);
    expect(explicit.test_runner?.command).toEqual(["npx", "vitest", "run"]);
  });

  it("explains tidy as one logged batch with preview vs apply", () => {
    for (const word of [
      "glue-free",
      '`integration: "none"`',
      "one logged batch",
      "apply: true",
      "expected_revision",
      "ready_to_build",
    ])
      expect(TIDY_INVENTION_TREE_TEXT.description).toContain(word);
    expect(tidied("Preview").apply).toBe(false);
    expect(tidied("Switch").apply).toBe(true);
  });

  it("matches each example's input to what its title says", () => {
    const byTitle = (prefix: string) =>
      CONFIGURE_INVENTION_TEXT.examples.find((e) => e.title.startsWith(prefix))
        ?.input as Record<string, unknown>;
    expect(byTitle("Preview").apply).toBeUndefined();
    expect(byTitle("Write the detected")).toMatchObject({
      detect: true,
      apply: true,
    });
    const builderExample = byTitle("Add a batch report");
    expect(builderExample["apply"]).toBe(true);
    expect(builderExample["builder"]).toEqual({
      command: ["my-builder", "--brief"],
      concurrency: 2,
    });
    expect(configured("Add a batch report").builder?.concurrency).toBe(2);
    expect(byTitle("Write an explicit")["apply"]).toBe(true);
    expect(configured("Write an explicit").apply).toBe(true);
    for (const example of CONFIGURE_INVENTION_TEXT.examples)
      expect(() =>
        configureInventionInputSchema.parse(example.input),
      ).not.toThrow();
  });
});
