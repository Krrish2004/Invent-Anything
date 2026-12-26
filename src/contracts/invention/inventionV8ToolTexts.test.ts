import { describe, expect, it } from "vitest";

import { decideInventionNodeInputSchema } from "../../domain/invention/inventionDecideRequest.js";
import { configureInventionInputSchema } from "../../domain/invention/inventionMaintenanceRequests.js";
import { surveyInventionTestsInputSchema } from "../../domain/invention/inventionSurveyRequests.js";
import { ADOPT_INVENTION_TEXT } from "./inventionAdoptToolText.js";
import { SUBMIT_INVENTION_BUILD_TEXT } from "./inventionBuildToolTexts.js";
import { CONFIGURE_INVENTION_TEXT } from "./inventionConfigureToolTexts.js";
import { DECIDE_INVENTION_NODE_TEXT } from "./inventionDecompositionToolTexts.js";
import { DISPATCH_INVENTION_TEXT } from "./inventionDispatchToolText.js";
import {
  REVERIFY_INVENTION_TEXT,
  SURVEY_INVENTION_TESTS_TEXT,
} from "./inventionMaintenanceToolTexts.js";

const has = (text: { description: string }, words: readonly string[]) => {
  for (const word of words) expect(text.description).toContain(word);
};

describe("v8 tool texts", () => {
  it("documents node test commands and file pins on decide, with valid examples", () => {
    has(DECIDE_INVENTION_NODE_TEXT, [
      "`test_command`",
      "`split`",
      "invention-expect",
      "--pattern",
      "never exits",
      "a `file`",
      "`sha256`",
    ]);
    for (const example of DECIDE_INVENTION_NODE_TEXT.examples)
      expect(
        decideInventionNodeInputSchema.safeParse(example.input).success,
      ).toBe(true);
    const titles = DECIDE_INVENTION_NODE_TEXT.examples.map((e) => e.title);
    expect(titles.some((t) => t.includes("invention-expect"))).toBe(true);
    expect(titles.some((t) => t.includes("prebuilt file"))).toBe(true);
    const pinned = DECIDE_INVENTION_NODE_TEXT.examples.find((e) =>
      e.title.includes("prebuilt file"),
    );
    const input = pinned!.input as { decision: { estimated_loc: number } };
    expect(input.decision.estimated_loc).toBe(1);
  });

  it("documents the test resolution order on submit", () => {
    has(SUBMIT_INVENTION_BUILD_TEXT, [
      "Test resolution order",
      "explicit `test_command`",
      "node's own `test_command`",
      "workspace runner",
    ]);
  });

  it("documents the builder preset on configure and dispatch", () => {
    has(CONFIGURE_INVENTION_TEXT, ["`preset`", "exactly one", "`model`"]);
    const preset = CONFIGURE_INVENTION_TEXT.examples.find((e) =>
      e.title.includes("claude"),
    );
    expect(configureInventionInputSchema.safeParse(preset?.input).success).toBe(
      true,
    );
    has(DISPATCH_INVENTION_TEXT, [
      'preset: "claude"',
      "ia invention-builder claude",
      "acceptEdits",
      "never uses a flag that skips permissions",
      ".ia/builds/<node>/attempt-<n>.log",
      "`log`",
      "`--progress`",
    ]);
  });

  it("documents the resumable survey", () => {
    has(SURVEY_INVENTION_TESTS_TEXT, [
      ".ia/survey.jsonl",
      "`resume: true`",
      "`concurrency`",
      "requires `isolate: true`",
      "baseline",
      "`--progress`",
    ]);
    for (const example of SURVEY_INVENTION_TESTS_TEXT.examples)
      expect(
        surveyInventionTestsInputSchema.safeParse(example.input).success,
      ).toBe(true);
  });

  it("documents progress events on reverify and adopt", () => {
    for (const text of [REVERIFY_INVENTION_TEXT, ADOPT_INVENTION_TEXT])
      has(text, [
        "`--progress`",
        "stderr",
        "`{ at, operation, event, node_id?, done, total }`",
        "MCP progress notifications are not sent",
      ]);
  });
});
