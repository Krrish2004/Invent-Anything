import { describe, expect, it } from "vitest";

import {
  errorLineOf,
  parseClaudeEnvelope,
  spendFromEnvelope,
} from "./inventionClaudeEnvelope.js";

describe("spendFromEnvelope", () => {
  it("sums the input token kinds and reads the cost", () => {
    const envelope = JSON.stringify({
      total_cost_usd: 0.25,
      usage: {
        input_tokens: 10,
        cache_creation_input_tokens: 20,
        cache_read_input_tokens: 30,
        output_tokens: 5,
      },
    });
    expect(spendFromEnvelope(envelope)).toEqual({
      usd: 0.25,
      runs: 1,
      input_tokens: 60,
      output_tokens: 5,
    });
  });

  it("keeps a small positive cost and zeroes a zero or negative one", () => {
    expect(spendFromEnvelope('{"total_cost_usd":0.5}')?.usd).toBe(0.5);
    expect(spendFromEnvelope('{"total_cost_usd":0.01}')?.usd).toBe(0.01);
    expect(spendFromEnvelope('{"total_cost_usd":0}')?.usd).toBe(0);
    expect(spendFromEnvelope('{"total_cost_usd":-2}')?.usd).toBe(0);
  });

  it("counts a token value of 1 and floors fractions, zeroing 0 and negatives", () => {
    const tokens = (usage: object) =>
      spendFromEnvelope(JSON.stringify({ usage }));
    expect(tokens({ output_tokens: 1 })?.output_tokens).toBe(1);
    expect(tokens({ output_tokens: 2.9 })?.output_tokens).toBe(2);
    expect(tokens({ output_tokens: 0 })?.output_tokens).toBe(0);
    expect(tokens({ output_tokens: -3 })?.output_tokens).toBe(0);
  });

  it("counts missing fields as zero", () => {
    expect(spendFromEnvelope('{"result":"x"}')).toEqual({
      usd: 0,
      runs: 1,
      input_tokens: 0,
      output_tokens: 0,
    });
  });

  it("finds the envelope on the last JSON line", () => {
    expect(spendFromEnvelope('noise\n{"total_cost_usd":1}\n')?.usd).toBe(1);
  });

  it("is null when the output is not an envelope", () => {
    expect(spendFromEnvelope("plain text")).toBeNull();
    expect(spendFromEnvelope("[1]")).toBeNull();
    expect(parseClaudeEnvelope("")).toBeNull();
  });
});

describe("errorLineOf", () => {
  const capped = {
    type: "result",
    subtype: "error_max_budget_usd",
    is_error: true,
    errors: ["Reached maximum budget ($1)"],
    total_cost_usd: 1.09,
  };

  it("names the per-run cap passed on the command line and the setting to raise", () => {
    expect(errorLineOf(capped, { kind: "planner", capUsd: 0.5 })).toBe(
      "claude stopped at the $0.50 per-run cap before answering; raise planner.max_run_usd to allow more.",
    );
    expect(errorLineOf(capped, { kind: "builder", capUsd: 2 })).toBe(
      "claude stopped at the $2.00 per-run cap before answering; raise builder.max_run_usd to allow more.",
    );
  });

  it("takes the cap from claude's error when none was passed, and omits it when there is none", () => {
    expect(errorLineOf(capped, { kind: "planner" })).toBe(
      "claude stopped at the $1.00 per-run cap before answering; raise planner.max_run_usd to allow more.",
    );
    expect(errorLineOf({ ...capped, errors: [] }, { kind: "builder" })).toBe(
      "claude stopped at the per-run cap before answering; raise builder.max_run_usd to allow more.",
    );
  });

  it("summarizes any other error without an answer, cut to 400 characters", () => {
    const other = { is_error: true, subtype: "error_during_execution" };
    expect(errorLineOf(other, { kind: "planner" })).toBe(
      "claude reported an error: error_during_execution",
    );
    expect(
      errorLineOf({ ...other, errors: ["a", "b"] }, { kind: "planner" }),
    ).toBe("claude reported an error: a; b");
    const long = errorLineOf(
      { ...other, errors: ["x".repeat(1000)] },
      { kind: "builder" },
    );
    expect(long).toHaveLength(400);
    expect(long?.endsWith("…")).toBe(true);
    expect(errorLineOf({ is_error: true }, { kind: "planner" })).toBe(
      "claude reported an error: unknown error",
    );
  });

  it("gives nothing for a run that answered or reported no error", () => {
    expect(errorLineOf({ is_error: false }, { kind: "planner" })).toBeNull();
    expect(errorLineOf({}, { kind: "planner" })).toBeNull();
    expect(
      errorLineOf(
        { is_error: true, result: "rate limited" },
        { kind: "builder" },
      ),
    ).toBeNull();
    expect(
      errorLineOf({ ...capped, result: "" }, { kind: "planner", capUsd: 1 }),
    ).toContain("per-run cap");
  });
});
