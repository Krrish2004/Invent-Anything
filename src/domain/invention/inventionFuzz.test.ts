import { describe, expect, it } from "vitest";

import { REPORT_CUT } from "./inventionDiff.js";
import {
  FUZZ_MAX_SEEDS,
  FUZZ_SEED_TOKEN,
  formatFuzzReport,
  fuzzExtension,
  fuzzInputName,
  fuzzOutcome,
  fuzzReducedName,
  fuzzSeeds,
  generatorOutcome,
  sameFuzzFailure,
  seededArgv,
  type FuzzFailure,
} from "./inventionFuzz.js";

const run = (code: number | null, stdout: string, timedOut = false) => ({
  code,
  stdout,
  timedOut,
});

const seeds = (start: number, count: number): number[] => {
  const result = fuzzSeeds(start, count);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const refusal = (start: number, count: number): string => {
  const result = fuzzSeeds(start, count);
  return result.ok ? "accepted" : result.error;
};

const mismatch = (seed: number, long = false): FuzzFailure => ({
  outcome: {
    kind: "output",
    seed,
    reason: "first difference at line 1",
    subject: run(0, long ? "s".repeat(1000) : "S"),
    oracle: run(0, long ? "o".repeat(1000) : "O"),
  },
});

describe("fuzzSeeds", () => {
  it("counts up from the start seed", () => {
    expect(seeds(7, 3)).toEqual([7, 8, 9]);
    expect(seeds(0, 1)).toEqual([0]);
  });

  it("gives the same seeds every time", () => {
    expect(seeds(41, 5)).toEqual([41, 42, 43, 44, 45]);
    expect(seeds(41, 5)).toEqual(seeds(41, 5));
  });

  it("refuses a start seed that is not a whole number from 0 up", () => {
    for (const start of [-1, 1.5, Number.NaN, 2 ** 60])
      expect(refusal(start, 3)).toContain("start seed");
  });

  it("refuses a count that is not a whole number from 1 to the limit", () => {
    for (const count of [0, -2, 2.5, Number.NaN, FUZZ_MAX_SEEDS + 1])
      expect(refusal(0, count)).toContain("seed count");
    expect(seeds(5, FUZZ_MAX_SEEDS)).toHaveLength(FUZZ_MAX_SEEDS);
  });

  it("refuses seeds past the largest exact whole number", () => {
    const last = Number.MAX_SAFE_INTEGER;
    expect(seeds(last, 1)).toEqual([last]);
    expect(refusal(last, 2)).toContain("last seed");
    expect(seeds(last - 1, 2)).toEqual([last - 1, last]);
    expect(refusal(last - 1, 3)).toContain("last seed");
    expect(refusal(last - 5, FUZZ_MAX_SEEDS)).toContain("last seed");
  });
});

describe("seededArgv", () => {
  it("replaces the token in every argument that has it", () => {
    const generator = ["gen", "--seed={seed}", "{seed}-{seed}.c"];
    const argv = seededArgv(generator, 42);
    expect(argv).toEqual(["gen", "--seed=42", "42-42.c"]);
  });

  it("replaces the token in the program word too", () => {
    expect(seededArgv(["gen-{seed}", "x"], 5)).toEqual(["gen-5", "x"]);
  });

  it("appends the seed as the last argument when no argument has the token", () => {
    const argv = seededArgv(["node", "gen.mjs"], 42);
    expect(argv).toEqual(["node", "gen.mjs", "42"]);
  });

  it("writes seed 0 and the largest seed as plain digits", () => {
    expect(seededArgv(["gen"], 0)).toEqual(["gen", "0"]);
    const big = seededArgv(["gen", "{seed}"], Number.MAX_SAFE_INTEGER);
    expect(big).toEqual(["gen", "9007199254740991"]);
  });

  it("leaves the argv it was given unchanged", () => {
    const generator = Object.freeze(["gen", FUZZ_SEED_TOKEN]);
    expect(seededArgv(generator, 3)).toEqual(["gen", "3"]);
    expect(generator).toEqual(["gen", "{seed}"]);
  });
});

describe("generatorOutcome", () => {
  it("is null when the generator exits 0 with an input", () => {
    expect(generatorOutcome(1, run(0, "int x;\n"))).toBeNull();
  });

  it("fails on a timeout, on an exit code other than 0 and on a kill", () => {
    const reason = (code: number | null, timedOut = false) =>
      generatorOutcome(4, run(code, "int x;\n", timedOut))?.reason;
    expect(reason(null, true)).toBe("timed out");
    expect(reason(3)).toBe("exit 3");
    expect(reason(null)).toBe("exit none");
  });

  it("fails when the generator prints no input", () => {
    expect(generatorOutcome(4, run(0, ""))).toEqual({
      kind: "generator",
      seed: 4,
      reason: "no output",
    });
    const blank = generatorOutcome(4, run(0, " \n\t\n"));
    expect(blank?.reason).toBe("no output");
  });
});

describe("fuzzOutcome", () => {
  it("matches equal exit codes and equal stdout up to trailing whitespace", () => {
    const outcome = fuzzOutcome(3, run(0, "a\nb"), run(0, "a\nb \n\n"));
    expect(outcome).toEqual({ kind: "match", seed: 3 });
  });

  it("tells a mismatch in output, in exit code and in both apart", () => {
    const output = fuzzOutcome(1, run(0, "a\nb"), run(0, "a\nc"));
    expect(output).toMatchObject({
      kind: "output",
      reason: "first difference at line 2",
    });
    const exit = fuzzOutcome(1, run(2, "a"), run(0, "a\n"));
    expect(exit).toMatchObject({
      kind: "exit",
      reason: "exit codes differ",
    });
    const both = fuzzOutcome(1, run(2, "x"), run(0, "y"));
    expect(both).toMatchObject({
      kind: "both",
      reason: "exit codes differ; first difference at line 1",
    });
  });

  it("reports a timeout of the subject or of the oracle", () => {
    const slow = run(null, "", true);
    const fine = run(0, "ok\n");
    expect(fuzzOutcome(2, slow, fine)).toMatchObject({ kind: "timeout" });
    expect(fuzzOutcome(2, fine, slow)).toMatchObject({ kind: "timeout" });
    expect(fuzzOutcome(2, slow, slow)).toMatchObject({
      kind: "timeout",
      reason: "timed out",
    });
  });

  it("keeps the seed and both runs for the report", () => {
    const subject = run(0, "S");
    const oracle = run(1, "O");
    expect(fuzzOutcome(9, subject, oracle)).toEqual({
      kind: "both",
      seed: 9,
      reason: "exit codes differ; first difference at line 1",
      subject,
      oracle,
    });
  });

  it("matches two runs that were both killed with the same output", () => {
    const outcome = fuzzOutcome(5, run(null, "x"), run(null, "x"));
    expect(outcome.kind).toBe("match");
  });
});

describe("sameFuzzFailure", () => {
  const output = fuzzOutcome(1, run(0, "a"), run(0, "b"));
  const exit = fuzzOutcome(1, run(2, "a"), run(0, "a"));
  const both = fuzzOutcome(1, run(2, "a"), run(0, "b"));
  const timeout = fuzzOutcome(1, run(null, "", true), run(0, "a"));
  const match = fuzzOutcome(1, run(0, "a"), run(0, "a"));

  it("holds when the candidate fails in the same way", () => {
    expect(sameFuzzFailure(output, output)).toBe(true);
    expect(sameFuzzFailure(exit, both)).toBe(true);
    expect(sameFuzzFailure(both, exit)).toBe(true);
    expect(sameFuzzFailure(timeout, timeout)).toBe(true);
  });

  it("does not hold when the candidate fails in another way or matches", () => {
    expect(sameFuzzFailure(output, exit)).toBe(false);
    expect(sameFuzzFailure(output, both)).toBe(false);
    expect(sameFuzzFailure(exit, output)).toBe(false);
    expect(sameFuzzFailure(output, timeout)).toBe(false);
    expect(sameFuzzFailure(output, match)).toBe(false);
  });

  it("does not hold when the oracle exits with another code", () => {
    // Cut into an input both tools reject, each with its own message.
    const rejected = fuzzOutcome(1, run(1, "a"), run(1, "b"));
    expect(rejected.kind).toBe("output");
    expect(sameFuzzFailure(output, rejected)).toBe(false);
    const oracleRejects = fuzzOutcome(1, run(0, "a"), run(1, "a"));
    expect(oracleRejects.kind).toBe("exit");
    expect(sameFuzzFailure(exit, oracleRejects)).toBe(false);
    const otherSubjectCode = fuzzOutcome(1, run(3, "a"), run(0, "a"));
    expect(sameFuzzFailure(exit, otherSubjectCode)).toBe(true);
  });

  it("holds for two timeouts whatever the oracle's exit code", () => {
    const slowOracle = fuzzOutcome(1, run(0, "a"), run(null, "", true));
    expect(slowOracle.kind).toBe("timeout");
    expect(sameFuzzFailure(timeout, slowOracle)).toBe(true);
    expect(sameFuzzFailure(slowOracle, timeout)).toBe(true);
  });

  it("never holds for a seed that matched", () => {
    expect(sameFuzzFailure(match, match)).toBe(false);
  });
});

describe("fuzz file names", () => {
  it("names the saved input and the reduced input after the seed", () => {
    expect(fuzzInputName(7, ".c")).toBe("seed-7.c");
    expect(fuzzReducedName(7, ".c")).toBe("seed-7.min.c");
    expect(fuzzInputName(12, "")).toBe("seed-12");
    expect(fuzzReducedName(12, "")).toBe("seed-12.min");
  });

  it("accepts an empty extension and dot-led extensions", () => {
    for (const text of ["", ".c", ".tar.gz", ".c++", ".min.js"])
      expect(fuzzExtension(text)).toEqual({ ok: true, value: text });
  });

  it("refuses an extension that is not dot-led or that holds a path", () => {
    const refused = ["c", ".", "..", ".c/../x", "/etc", ". c", ".a.b.c.d"];
    for (const text of [...refused, `.${"x".repeat(17)}`, ".c\n"])
      expect(fuzzExtension(text).ok).toBe(false);
    const result = fuzzExtension("../x");
    expect(result.ok ? "accepted" : result.error).toContain('"../x"');
  });
});

describe("formatFuzzReport", () => {
  it("prints one line when every seed matched", () => {
    expect(formatFuzzReport([], 200)).toBe("200 of 200 seeds match");
  });

  it("prints a mismatch as the differential runner does, then the saved files and the tally", () => {
    const failure = {
      ...mismatch(7),
      input: "out/seed-7.c",
      reduced: "out/seed-7.min.c",
    };
    const expected = [
      "MISMATCH seed 7: first difference at line 1",
      "  subject exit 0, oracle exit 0",
      '  subject stdout: "S"',
      '  oracle stdout: "O"',
      "  input: out/seed-7.c",
      "  reduced input: out/seed-7.min.c",
      "9 of 10 seeds match",
    ].join("\n");
    expect(formatFuzzReport([failure], 10)).toBe(expected);
  });

  it("leaves out the saved files when none was saved", () => {
    const text = formatFuzzReport([mismatch(2)], 2);
    expect(text).not.toContain("input");
    expect(text.split("\n")).toHaveLength(5);
  });

  it("cuts both outputs to the differential runner's length", () => {
    const text = formatFuzzReport([mismatch(1, true)], 1);
    expect(text).toContain("s".repeat(REPORT_CUT));
    expect(text).not.toContain("s".repeat(REPORT_CUT + 1));
    expect(text).toContain("o".repeat(REPORT_CUT));
    expect(text).not.toContain("o".repeat(REPORT_CUT + 1));
  });

  it("shows at most five failures but counts them all", () => {
    const all = Array.from({ length: 8 }, (_, seed) => mismatch(seed));
    const text = formatFuzzReport(all, 10);
    expect(text).toContain("MISMATCH seed 4:");
    expect(text).not.toContain("MISMATCH seed 5:");
    expect(text.endsWith("\n2 of 10 seeds match")).toBe(true);
  });

  it("takes the number of all failing seeds when only the first were kept", () => {
    const text = formatFuzzReport([mismatch(3), mismatch(8)], 100, 40);
    expect(text).toContain("MISMATCH seed 8:");
    expect(text.endsWith("\n60 of 100 seeds match")).toBe(true);
  });

  it("reports a generator failure in one line", () => {
    const outcome = generatorOutcome(13, run(2, ""));
    if (outcome === null) throw new Error("expected a generator failure");
    const lines = formatFuzzReport([{ outcome }], 4).split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("GENERATOR FAILED seed 13: exit 2");
    expect(lines[1]).toBe("3 of 4 seeds match");
  });

  it("names which run timed out", () => {
    const outcome = fuzzOutcome(6, run(null, "", true), run(0, "ok\n"));
    if (outcome.kind !== "timeout") throw new Error("expected a timeout");
    const text = formatFuzzReport([{ outcome, input: "out/seed-6.c" }], 1);
    expect(text).toContain("MISMATCH seed 6: timed out");
    expect(text).toContain("  subject timed out, oracle exit 0");
    expect(text).toContain("  input: out/seed-6.c");
    expect(text).not.toContain("reduced input");
  });
});
