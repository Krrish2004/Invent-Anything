import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { err, ok } from "../../domain/result.js";
import {
  couldNotStart,
  cut,
  notStartedLimitation,
  OUTPUT_LIMIT,
  type RunResult,
} from "./InventionRunStart.js";

const ran = (exit_code: number | null, output_tail = "", timed_out = false) =>
  ok({ exit_code, output_tail, timed_out, duration_ms: 1 }) as RunResult;

describe("cut", () => {
  it("keeps text at the limit and cuts longer text with an ellipsis", () => {
    expect(cut("x".repeat(OUTPUT_LIMIT))).toHaveLength(OUTPUT_LIMIT);
    const long = cut("x".repeat(OUTPUT_LIMIT + 1));
    expect(long).toHaveLength(OUTPUT_LIMIT);
    expect(long.endsWith("…")).toBe(true);
    expect(cut("abcdef", 4)).toBe("abc…");
  });
});

describe("couldNotStart", () => {
  const preset = { preset: true, costed: false };

  it("names a spawn failure for any command", () => {
    const failed = err(
      new AnalysisInputError("op", { userMessage: "spawn x ENOENT" }),
    ) as RunResult;
    expect(couldNotStart(failed, { preset: false, costed: false })).toBe(
      "spawn x ENOENT",
    );
  });

  it("counts a preset run that exited non-zero with no cost", () => {
    expect(couldNotStart(ran(1, "  runtime missing \n"), preset)).toBe(
      "runtime missing",
    );
    expect(couldNotStart(ran(2), preset)).toBe("exited with 2");
  });

  it("leaves a run alone that answered, passed, timed out or is no preset", () => {
    expect(
      couldNotStart(ran(1), { preset: true, costed: true }),
    ).toBeUndefined();
    expect(couldNotStart(ran(0), preset)).toBeUndefined();
    expect(couldNotStart(ran(1, "", true), preset)).toBeUndefined();
    expect(
      couldNotStart(ran(1), { preset: false, costed: false }),
    ).toBeUndefined();
  });
});

describe("notStartedLimitation", () => {
  it("says could not start once and asks for a rerun", () => {
    expect(
      notStartedLimitation(
        "builder",
        "1.2",
        "The builder could not start: spawn ENOENT",
      ),
    ).toBe(
      "Node 1.2: the builder could not start (spawn ENOENT), so IA stopped; fix it and rerun.",
    );
    expect(notStartedLimitation("planner", "1", undefined)).toContain(
      "(no reason given)",
    );
  });
});
