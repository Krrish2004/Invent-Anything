import { describe, expect, it } from "vitest";

import {
  diffPlanOf,
  isPlainDiff,
  parseDiffArgv,
  type DiffOptionFields,
  type DiffPlan,
} from "./inventionDiffPlan.js";

// The two messages that the tests of the command pin for `parseArgv`.
const NOT_JSON = "--subject must be a JSON array of strings";
const NOT_ARGV =
  "--oracle must be a JSON array of 1 to 32 strings of 1 to 4096 characters";
const ONE_REFERENCE = "give exactly one of --oracle and --expected-ext";

const SUBJECT = ["node", "bin/run-compiled.mjs"];
const ORACLE = ["node", "bin/interpret.mjs"];
const ORACLE_TEXT = JSON.stringify(ORACLE);
const STAGES = [
  { name: "parse", argv: ["bin/cc", "--run-at", "parse"] },
  { name: "emit", argv: ["bin/cc", "--run-at", "emit"] },
];
/** What a plan holds when no switch and no time limit is changed. */
const REST = { stdin: false, timeoutMs: 10_000, summary: false };

type Over = Partial<DiffOptionFields>;

/** The options of a run with a good subject and nothing else, changed by `over`. */
const fields = (over: Over): DiffOptionFields => ({
  subject: JSON.stringify(SUBJECT),
  ...REST,
  ...over,
});

const planOf = (over: Over): DiffPlan => {
  const result = diffPlanOf(fields(over));
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const refusal = (over: Over): string => {
  const result = diffPlanOf(fields(over));
  return result.ok ? "accepted" : result.error;
};

const refused = (error: string) => ({ ok: false, error });

describe("parseDiffArgv", () => {
  it("reads a JSON array of argv strings, up to the longest the rule allows", () => {
    const short = parseDiffArgv("subject", '["node","bin/a.mjs"]');
    expect(short).toEqual({ ok: true, value: ["node", "bin/a.mjs"] });
    const argv = [...Array.from({ length: 31 }, () => "x"), "y".repeat(4096)];
    const long = parseDiffArgv("oracle", JSON.stringify(argv));
    expect(long).toEqual({ ok: true, value: argv });
  });

  it("gives the two messages of the command, word for word", () => {
    const text = parseDiffArgv("subject", "node bin/a.mjs");
    expect(text).toEqual(refused(NOT_JSON));
    expect(parseDiffArgv("oracle", "[]")).toEqual(refused(NOT_ARGV));
  });

  it("refuses text that is not JSON", () => {
    for (const text of ["", '["node"', "['node']", "node"])
      expect(parseDiffArgv("subject", text)).toEqual(refused(NOT_JSON));
  });

  it("refuses JSON that is not 1 to 32 strings of 1 to 4096 characters", () => {
    const values = [
      Array.from({ length: 33 }, () => "x"),
      "node",
      { 0: "node" },
      ["node", 2],
      ["node", ""],
      ["x".repeat(4097)],
      null,
    ];
    for (const value of values) {
      const parsed = parseDiffArgv("oracle", JSON.stringify(value));
      expect(parsed).toEqual(refused(NOT_ARGV));
    }
  });
});

describe("diffPlanOf", () => {
  it("makes an oracle plan", () => {
    const plan = planOf({ oracle: ORACLE_TEXT });
    expect(plan).toEqual({ subject: SUBJECT, oracle: ORACLE, ...REST });
  });

  it("makes a golden plan", () => {
    const golden = { subject: SUBJECT, expectedExt: ".expected", ...REST };
    expect(planOf({ expectedExt: ".expected" })).toEqual(golden);
  });

  it("passes the two switches and the time limit on", () => {
    const over = { stdin: true, timeoutMs: 250, summary: true };
    expect(planOf({ oracle: ORACLE_TEXT, ...over })).toMatchObject(over);
  });

  it("leaves out the key of every option that is not given", () => {
    // toEqual takes a key set to undefined for an absent key, so the keys are read.
    const plan = planOf({
      oracle: ORACLE_TEXT,
      expectedExt: undefined,
      expectedFailures: undefined,
      manifest: undefined,
      stages: undefined,
    });
    const keys = Object.keys(plan).toSorted().join(" ");
    expect(keys).toBe("oracle stdin subject summary timeoutMs");
    const golden = planOf({ oracle: undefined, expectedExt: ".out" });
    expect(Object.hasOwn(golden, "expectedExt")).toBe(true);
    for (const key of ["oracle", "expectedFailures", "manifest", "stages"])
      expect(Object.hasOwn(golden, key), key).toBe(false);
  });

  it("refuses both an oracle and an expected suffix, and neither", () => {
    const both = { oracle: ORACLE_TEXT, expectedExt: ".expected" };
    expect(refusal(both)).toBe(ONE_REFERENCE);
    expect(refusal({})).toBe(ONE_REFERENCE);
  });

  it("refuses a bad subject before it looks at anything else", () => {
    expect(refusal({ subject: "node bin/a.mjs" })).toBe(NOT_JSON);
    const empty = { subject: "[]", oracle: "[]", stages: "[]" };
    expect(refusal(empty)).toBe(
      "--subject must be a JSON array of 1 to 32 strings of 1 to 4096 characters",
    );
  });

  it("refuses a bad oracle, and checks it before the stages", () => {
    expect(refusal({ oracle: "[]", stages: "[]" })).toBe(NOT_ARGV);
    expect(refusal({ stages: "[]" })).toBe(ONE_REFERENCE);
  });

  it("refuses a bad suffix with the sentence of goldenSuffix", () => {
    expect(refusal({ expectedExt: ".exit" })).toBe(
      "--expected-ext must not be .exit, the suffix of the exit code files",
    );
    expect(refusal({ expectedExt: "out/a" })).toBe(
      '--expected-ext "out/a" must hold no slash, no backslash, no NUL and no white space',
    );
  });

  it("keeps good stages in their order", () => {
    const over = { oracle: ORACLE_TEXT, stages: JSON.stringify(STAGES) };
    expect(planOf(over).stages).toEqual(STAGES);
  });

  it("refuses bad stages and puts the name of the option in front", () => {
    const over = { oracle: ORACLE_TEXT, stages: '[{"name":"parse"}]' };
    expect(refusal(over)).toBe(
      "--stages stage 1 needs a name and an argv and nothing else",
    );
    expect(refusal({ ...over, stages: "parse emit" })).toBe(
      "--stages must be a JSON array of 1 to 16 stages",
    );
  });

  it("drops a leading ./ from the two paths", () => {
    const plan = planOf({
      oracle: ORACLE_TEXT,
      expectedFailures: "./suite/known.txt",
      manifest: "././suite/SHA256SUMS",
    });
    expect(plan.expectedFailures).toBe("suite/known.txt");
    expect(plan.manifest).toBe("suite/SHA256SUMS");
  });

  it("keeps a path with no leading ./ as it is given", () => {
    const paths = ["suite/known.txt", "../known.txt", ".known", "/x/known"];
    for (const path of paths) {
      const over = { expectedFailures: path, manifest: path };
      const plan = planOf({ oracle: ORACLE_TEXT, ...over });
      expect(plan).toMatchObject(over);
    }
  });

  it("keeps a path relative when more slashes follow its ./", () => {
    const plan = planOf({ oracle: ORACLE_TEXT, manifest: ".//suite/SUMS" });
    expect(plan.manifest).toBe("suite/SUMS");
  });

  it("refuses a path that names no file", () => {
    for (const manifest of ["./", "././", ".//", ""])
      expect(refusal({ oracle: ORACLE_TEXT, manifest })).toBe(
        "--manifest must name a file",
      );
    const list = { oracle: ORACLE_TEXT, expectedFailures: "./" };
    expect(refusal(list)).toBe("--expected-failures must name a file");
  });
});

describe("isPlainDiff", () => {
  it("is true for an oracle run with none of the newer options", () => {
    const plan = planOf({ oracle: ORACLE_TEXT, stdin: true, timeoutMs: 300 });
    if (!isPlainDiff(plan)) throw new Error("the plan is not plain");
    // The guard tells the compiler that the oracle of a plain run is set.
    const oracle: readonly string[] = plan.oracle;
    expect(oracle).toEqual(ORACLE);
  });

  it("is false for a golden run", () => {
    expect(isPlainDiff(planOf({ expectedExt: ".expected" }))).toBe(false);
  });

  it("is false for each newer option beside an oracle", () => {
    const newer: Over[] = [
      { expectedFailures: "suite/known.txt" },
      { manifest: "suite/SHA256SUMS" },
      { stages: JSON.stringify(STAGES) },
      { summary: true },
    ];
    for (const over of newer) {
      const plan = planOf({ oracle: ORACLE_TEXT, ...over });
      expect(isPlainDiff(plan), Object.keys(over).join(" ")).toBe(false);
    }
  });
});
