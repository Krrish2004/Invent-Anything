import { describe, expect, it } from "vitest";

import { REPORT_CUT } from "./inventionDiff.js";
import {
  STAGES_MAX,
  parseStages,
  stageLine,
  type StageSpec,
} from "./inventionDiffStages.js";

const LIST_RULE = "must be a JSON array of 1 to 16 stages";
const SHAPE_RULE = "needs a name and an argv and nothing else";
const NAME_RULE =
  "needs a name that is a lower-case letter followed by up to 31 lower-case letters, digits, underscores or hyphens";
const ARGV_RULE =
  "needs an argv that is a JSON array of 1 to 32 strings of 1 to 4096 characters";

const ARGV = ["bin/cc", "--run-at"];
const stage = (name: unknown, argv: unknown = ARGV) => ({ name, argv });

const stages = (count: number) =>
  Array.from({ length: count }, (_, index) => stage(`s${index}`));

const parsed = (value: unknown): StageSpec[] => {
  const result = parseStages(JSON.stringify(value));
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const refusal = (value: unknown): string => {
  const result = parseStages(JSON.stringify(value));
  return result.ok ? "accepted" : result.error;
};

describe("parseStages", () => {
  it("keeps a good list in its order", () => {
    const list = [
      stage("parse", ["bin/cc", "--run-at", "parse"]),
      stage("lower", ["bin/cc", "--run-at", "lower"]),
      stage("emit", ["node", "tools/run.mjs", "a b $HOME"]),
    ];
    expect(parsed(list)).toEqual(list);
  });

  it("takes the longest list, name and argv the rule allows", () => {
    expect(parsed(stages(STAGES_MAX))).toHaveLength(STAGES_MAX);
    const name = `p${"a1_-".repeat(8)}`.slice(0, 32);
    const words = Array.from({ length: 31 }, () => "x");
    const argv = [...words, "y".repeat(4096)];
    expect(parsed([stage(name, argv)])).toEqual([{ name, argv }]);
  });

  it("refuses text that is not JSON", () => {
    for (const text of ["parse lower emit", "", '[{"name":"parse"'])
      expect(parseStages(text)).toEqual({ ok: false, error: LIST_RULE });
  });

  it("refuses JSON that is not an array", () => {
    for (const value of [stage("parse"), "parse", 3, null])
      expect(refusal(value)).toBe(LIST_RULE);
  });

  it("refuses an empty list", () => {
    expect(refusal([])).toBe(LIST_RULE);
  });

  it("refuses 17 stages", () => {
    expect(refusal(stages(STAGES_MAX + 1))).toBe(LIST_RULE);
  });

  it("refuses a stage with a missing key and says which stage", () => {
    const list = [stage("parse"), { name: "lower" }];
    expect(refusal(list)).toBe(`stage 2 ${SHAPE_RULE}`);
    expect(refusal([{ argv: ARGV }])).toBe(`stage 1 ${SHAPE_RULE}`);
    const misnamed = { name: "parse", args: ARGV };
    expect(refusal([misnamed])).toBe(`stage 1 ${SHAPE_RULE}`);
  });

  it("refuses a stage with an extra key", () => {
    const extra = { ...stage("lower"), cwd: "build" };
    expect(refusal([stage("parse"), extra])).toBe(`stage 2 ${SHAPE_RULE}`);
  });

  it("refuses a stage that is not an object", () => {
    for (const value of ["parse", 7, null, ["parse", ARGV]])
      expect(refusal([value])).toBe(`stage 1 ${SHAPE_RULE}`);
  });

  it("refuses a bad name", () => {
    const long = `a${"b".repeat(32)}`;
    for (const name of ["Parse", "1st", "_x", "", "a b", "é", long, 7, null])
      expect(refusal([stage(name)])).toBe(`stage 1 ${NAME_RULE}`);
  });

  it("refuses a repeated name, neighbours or not", () => {
    // The earlier use is neither the first stage nor the one just before.
    const apart = [
      stage("parse"),
      stage("lower"),
      stage("emit"),
      stage("lower"),
    ];
    expect(refusal(apart)).toBe("the stage name lower is used twice");
    const neighbours = [stage("parse"), stage("parse")];
    expect(refusal(neighbours)).toBe("the stage name parse is used twice");
  });

  it("refuses an empty argv", () => {
    expect(refusal([stage("parse", [])])).toBe(`stage 1 ${ARGV_RULE}`);
  });

  it("refuses an argv word that is not a string", () => {
    const list = [stage("parse"), stage("lower", ["bin/cc", 2])];
    expect(refusal(list)).toBe(`stage 2 ${ARGV_RULE}`);
  });

  it("refuses an argv outside the rule of the subject argv", () => {
    const many = Array.from({ length: 33 }, () => "x");
    for (const argv of ["bin/cc", many, ["bin/cc", ""], ["x".repeat(4097)]])
      expect(refusal([stage("parse", argv)])).toBe(`stage 1 ${ARGV_RULE}`);
  });
});

describe("stageLine", () => {
  it("names the first stage that differs, with its reason", () => {
    const line = stageLine([
      { name: "parse", reason: null },
      { name: "lower", reason: "first difference at line 3" },
    ]);
    expect(line).toBe(
      "  first failing stage: lower (first difference at line 3)",
    );
  });

  it("says the fault is after the last stage when every stage matches", () => {
    const line = stageLine([
      { name: "parse", reason: null },
      { name: "emit", reason: null },
    ]);
    expect(line).toBe("  every stage matches; the fault is after stage emit");
  });

  it("names the first failing stage when two fail", () => {
    const line = stageLine([
      { name: "parse", reason: null },
      { name: "lower", reason: "exit codes differ" },
      { name: "emit", reason: "timed out" },
    ]);
    expect(line).toBe("  first failing stage: lower (exit codes differ)");
  });

  it("keeps a reason on one line and cuts it where a mismatch's outputs are cut", () => {
    const reason = `cannot run: spawn failed\n    at ${"x".repeat(1000)}`;
    const shown = `cannot run: spawn failed at ${"x".repeat(1000)}`;
    expect(stageLine([{ name: "parse", reason }])).toBe(
      `  first failing stage: parse (${shown.slice(0, REPORT_CUT)})`,
    );
  });

  it("says that no stage was run for an empty list", () => {
    expect(stageLine([])).toBe("  no stage was run");
  });
});
