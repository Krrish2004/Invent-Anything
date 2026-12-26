import { describe, expect, it } from "vitest";

import { plannerCommand, plannerRoute } from "./InventionPlannerCommand.js";

const base = { timeout_ms: 1000, attempts: 1 };
const probe = {
  plannerPreset: (_preset: "claude", model: string) => [
    "rea",
    "invention-planner",
    "claude",
    "--model",
    model,
  ],
};

describe("planner defaults", () => {
  it("plans with opus when no model is configured", () => {
    const planner = { ...base, preset: "claude" as const };
    const command = plannerCommand(probe, planner);
    expect(command.ok && command.value.at(-1)).toBe("opus");
    expect(plannerRoute(probe, planner)).toEqual({ model: "opus" });
  });

  it("adds no small model by default and keeps a configured one", () => {
    const route = plannerRoute(probe, {
      ...base,
      preset: "claude" as const,
      small_model: "haiku",
    });
    expect(route.model).toBe("opus");
    expect(route.small?.model).toBe("haiku");
  });
});
