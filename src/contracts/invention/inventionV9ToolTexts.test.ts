import { describe, expect, it } from "vitest";

import { configureInventionInputSchema } from "../../domain/invention/inventionMaintenanceRequests.js";
import { CONFIGURE_INVENTION_TEXT } from "./inventionConfigureToolTexts.js";
import { DISPATCH_INVENTION_TEXT } from "./inventionDispatchToolText.js";
import { PROMPT_CONTRACTS } from "../promptContracts.js";

describe("v9 tool texts", () => {
  it("documents the planner on configure, with a valid example", () => {
    for (const word of [
      "`planner`",
      "ia invention-planner",
      "plan_invention",
      "read-only",
    ])
      expect(CONFIGURE_INVENTION_TEXT.description).toContain(word);
    const example = CONFIGURE_INVENTION_TEXT.examples.find((e) =>
      e.title.includes("planner"),
    );
    expect(example).toBeDefined();
    const parsed = configureInventionInputSchema.parse(example?.input);
    expect(parsed.planner?.preset).toBe("claude");
  });

  it("tells dispatch that IA submits and how runs are isolated with or without an API key", () => {
    for (const word of [
      "IA submits the build",
      "`--bare`",
      "`--safe-mode`",
      "`ANTHROPIC_API_KEY`",
      "OAuth",
    ])
      expect(DISPATCH_INVENTION_TEXT.description).toContain(word);
  });

  it("offers plan_invention as an optional step of the guided workflow", () => {
    const prompt = PROMPT_CONTRACTS.find((p) => p.name === "invent_anything");
    const steps: readonly {
      tools: readonly string[];
      availability?: string;
      instruction: string;
    }[] = prompt?.steps ?? [];
    const step = steps.find((s) => s.tools.includes("plan_invention"));
    expect(step?.availability).toBe("optional");
    expect(step?.instruction).toContain("decide the nodes yourself");
  });
});
