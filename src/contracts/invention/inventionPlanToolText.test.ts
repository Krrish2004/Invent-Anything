import { describe, expect, it } from "vitest";

import { planInventionInputSchema } from "../../domain/invention/inventionPlanRequests.js";
import { PLAN_INVENTION_TEXT } from "./inventionPlanToolText.js";

describe("plan_invention tool text", () => {
  it("has valid titled examples, with preview as the default", () => {
    for (const example of PLAN_INVENTION_TEXT.examples) {
      expect(example.title.trim()).not.toBe("");
      expect(planInventionInputSchema.safeParse(example.input).success).toBe(
        true,
      );
    }
    const first = PLAN_INVENTION_TEXT.examples[0];
    expect(planInventionInputSchema.parse(first?.input).apply).toBe(false);
  });

  it("documents the planner config, the brief, validation, retries, the answer file and the result", () => {
    for (const word of [
      "`planner`",
      ".ia/config.json",
      "`attempts` 1 to 3",
      "refused without one",
      "Without `apply`",
      ".ia/briefs/plan-<id>.md",
      "parent's glue",
      "at most 120 lines",
      "prior-art candidates",
      "validates every answer with its own rules",
      "record_invention_knowledge",
      "decide_invention_node",
      "appended to the brief",
      "`max_nodes`",
      ".ia/briefs/plan-<id>.answer.json",
      "4000 characters",
      "`planned`",
      "`decided: null`",
      "`--progress`",
      "ia invention-bisect finds its first bad point",
    ])
      expect(PLAN_INVENTION_TEXT.description).toContain(word);
  });

  it("states the safety: the user's command, read-only claude preset, no permission bypass", () => {
    for (const word of [
      "not a sandbox",
      "user's permissions",
      "ia invention-planner claude",
      "--json-schema",
      "Read, Glob and Grep",
      "--permission-mode default",
      "no permission bypass",
    ])
      expect(PLAN_INVENTION_TEXT.description).toContain(word);
  });

  it("shows the preview, a limited run and two named nodes", () => {
    const [preview, limited, chosen] = PLAN_INVENTION_TEXT.examples.map(
      (e) => e.input as Record<string, unknown>,
    );
    expect(preview).toEqual({ workspace: "/work/ia-demo" });
    expect(limited).toEqual({
      workspace: "/work/ia-demo",
      apply: true,
      max_nodes: 20,
    });
    expect(chosen).toEqual({
      workspace: "/work/ia-demo",
      apply: true,
      node_ids: ["1.1", "1.2"],
    });
  });
});
