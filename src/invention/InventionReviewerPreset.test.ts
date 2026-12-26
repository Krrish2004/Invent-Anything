import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";

import { describe, expect, it } from "vitest";

import type { InventionAgentProbe } from "../application/invention/InventionAgentRun.js";
import { presetReviewerCommand } from "./InventionReviewerPreset.js";

// Bound to its port type once, so the compiler compares the two signatures.
const reviewerPreset: NonNullable<InventionAgentProbe["reviewerPreset"]> =
  presetReviewerCommand;

describe("presetReviewerCommand", () => {
  it("runs the ia CLI's invention-reviewer with the model and the answer kind", () => {
    const command = reviewerPreset("claude", "opus", { answer: "review" });
    expect(command[0]).toBe(process.execPath);
    expect(command.slice(2)).toEqual([
      "invention-reviewer",
      "claude",
      "--model",
      "opus",
      "--answer",
      "review",
    ]);
    expect(isAbsolute(command[1]!)).toBe(true);
    expect(command[1]).toMatch(/scripts\/ia\.mjs$/u);
    expect(existsSync(command[1]!)).toBe(true);
  });

  it("asks for a completeness map when that is the answer kind", () => {
    const command = reviewerPreset("claude", "sonnet", {
      answer: "completeness",
    });
    expect(command.slice(-4)).toEqual([
      "--model",
      "sonnet",
      "--answer",
      "completeness",
    ]);
  });

  it("adds --max-budget-usd after the answer kind only when given", () => {
    const capped = reviewerPreset("claude", "opus", {
      answer: "review",
      maxRunUsd: 0.25,
    });
    expect(capped.slice(-4)).toEqual([
      "--answer",
      "review",
      "--max-budget-usd",
      "0.25",
    ]);
    expect(
      reviewerPreset("claude", "opus", { answer: "review" }),
    ).not.toContain("--max-budget-usd");
  });
});
