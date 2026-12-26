import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";

import { describe, expect, it } from "vitest";

import {
  presetBuilderCommand,
  presetDiffCommand,
  presetPlannerCommand,
} from "./InventionBuilderPreset.js";

describe("presetBuilderCommand", () => {
  it("runs the ia CLI's invention-builder with the model", () => {
    const command = presetBuilderCommand("claude", "opus");
    expect(command[0]).toBe(process.execPath);
    expect(command.slice(2)).toEqual([
      "invention-builder",
      "claude",
      "--model",
      "opus",
    ]);
    expect(isAbsolute(command[1]!)).toBe(true);
    expect(command[1]).toMatch(/scripts\/ia\.mjs$/u);
    expect(existsSync(command[1]!)).toBe(true);
  });
});

describe("presetPlannerCommand", () => {
  it("runs the ia CLI's invention-planner with the model", () => {
    const command = presetPlannerCommand("claude", "haiku");
    expect(command[0]).toBe(process.execPath);
    expect(command.slice(2)).toEqual([
      "invention-planner",
      "claude",
      "--model",
      "haiku",
    ]);
    expect(command[1]).toMatch(/scripts\/ia\.mjs$/u);
    expect(existsSync(command[1]!)).toBe(true);
  });
});

describe("preset commands with a run cap", () => {
  it("add --max-budget-usd after the model only when given", () => {
    expect(presetBuilderCommand("claude", "opus", 2).slice(-4)).toEqual([
      "--model",
      "opus",
      "--max-budget-usd",
      "2",
    ]);
    expect(presetPlannerCommand("claude", "haiku", 0.25).slice(-2)).toEqual([
      "--max-budget-usd",
      "0.25",
    ]);
    expect(presetBuilderCommand("claude", "opus")).not.toContain(
      "--max-budget-usd",
    );
    expect(presetPlannerCommand("claude", "opus")).not.toContain(
      "--max-budget-usd",
    );
  });
});

describe("presetDiffCommand", () => {
  it("runs the ia CLI's invention-diff, to which a test_command adds its flags", () => {
    const command = presetDiffCommand();
    expect(command[0]).toBe(process.execPath);
    expect(command.slice(2)).toEqual(["invention-diff"]);
    expect(isAbsolute(command[1]!)).toBe(true);
    expect(command[1]).toMatch(/scripts\/ia\.mjs$/u);
    expect(existsSync(command[1]!)).toBe(true);
  });
});
