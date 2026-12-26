import { describe, expect, it } from "vitest";

import { attemptsFor } from "./InventionPlanAttempts.js";

const normal = ["rea", "invention-planner", "claude", "--model", "sonnet"];
const smallCommand = ["rea", "invention-planner", "claude", "--model", "haiku"];
const small = { command: smallCommand, model: "haiku", depth: 3 };
// attemptsFor reads only planner.attempts of the full planner config.
const site = (extra: object = {}) =>
  ({
    planner: { attempts: 2 },
    command: normal,
    ...extra,
  }) as unknown as Parameters<typeof attemptsFor>[0];

describe("attemptsFor", () => {
  it("runs the normal command `attempts` times without a small model", () => {
    expect(attemptsFor(site(), "1.2.3.4")).toEqual([
      { command: normal },
      { command: normal },
    ]);
  });

  it("names the normal model on each attempt only when the site has one", () => {
    expect(attemptsFor(site({ model: "sonnet" }), "1")).toEqual([
      { command: normal, model: "sonnet" },
      { command: normal, model: "sonnet" },
    ]);
    for (const attempt of attemptsFor(site(), "1"))
      expect(attempt).not.toHaveProperty("model");
  });

  it("plans a node at the small depth with the small model, then once with the normal one", () => {
    expect(attemptsFor(site({ model: "sonnet", small }), "1.2.3")).toEqual([
      { command: smallCommand, model: "haiku" },
      { command: smallCommand, model: "haiku" },
      { command: normal, model: "sonnet" },
    ]);
    expect(attemptsFor(site({ small }), "1.2.3.4")).toHaveLength(3);
  });

  it("keeps a node above the small depth on the normal model", () => {
    expect(attemptsFor(site({ model: "sonnet", small }), "1.2")).toEqual([
      { command: normal, model: "sonnet" },
      { command: normal, model: "sonnet" },
    ]);
  });
});
