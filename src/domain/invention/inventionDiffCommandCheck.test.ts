import { describe, expect, it } from "vitest";

import { diffCommandProblem } from "./inventionDiffCommandCheck.js";

const SUBJECT = '["node","bin/run-compiled.mjs"]';
const ORACLE = '["node","bin/interpret.mjs"]';
const CORPUS = "corpus/*.tiny";
const STAGES = '[{"name":"parse","argv":["bin/cc","--run-at","parse"]}]';

const NO_SUBJECT = "test_command runs invention-diff without --subject";
const NO_CORPUS = "test_command runs invention-diff without --corpus";
const NOT_WHOLE =
  "test_command gives --timeout-ms a value that is not a whole number";
const SAME =
  "test_command compares a command with itself (--subject equals --oracle), so it can never fail";
const ONE_REFERENCE = "give exactly one of --oracle and --expected-ext";
const SUBJECT_RULE =
  "--subject must be a JSON array of 1 to 32 strings of 1 to 4096 characters";
const EXIT_SUFFIX =
  "--expected-ext must not be .exit, the suffix of the exit code files";

const noValue = (option: string): string =>
  `test_command gives ${option} no value`;

const wrong = (reason: string): string =>
  `test_command's invention-diff options are wrong: ${reason}`;

/** The problem of a command with these words after the command word. */
const problem = (...words: string[]): string | undefined =>
  diffCommandProblem(["node", "scripts/ia.mjs", "invention-diff", ...words]);

const BASE = ["--subject", SUBJECT, "--corpus", CORPUS];

/** The problem of a good oracle run with more words after its options. */
const oracleRun = (...more: string[]): string | undefined =>
  problem(...BASE, "--oracle", ORACLE, ...more);

/** The problem of a good golden run with more words after its options. */
const goldenRun = (...more: string[]): string | undefined =>
  problem(...BASE, "--expected-ext", ".expected", ...more);

describe("diffCommandProblem on a command that is fine", () => {
  it("accepts a command in the shape of the archived compiler run", () => {
    // The archived command, with the paths of its machine replaced.
    const command = [
      "/usr/bin/node",
      "/opt/rea/scripts/ia.mjs",
      "invention-diff",
      "--subject",
      '["node","bin/run-compiled.mjs"]',
      "--oracle",
      '["node","bin/interpret.mjs"]',
      "--corpus",
      "corpus/*.tiny",
    ];
    expect(diffCommandProblem(command)).toBeUndefined();
  });

  it("accepts every option of the command beside an oracle or a suffix", () => {
    const limits = ["--stdin", "--timeout-ms", "500", "--summary"];
    const files = ["--manifest", "suite/SHA256SUMS", "--stages", STAGES];
    const list = ["--expected-failures", "suite/known.txt"];
    expect(oracleRun(...limits, ...files, ...list)).toBeUndefined();
    expect(goldenRun(...limits, ...files, ...list)).toBeUndefined();
  });

  it("reads the = form of every option that takes a value", () => {
    const words = [
      `--subject=${SUBJECT}`,
      `--corpus=${CORPUS}`,
      "--timeout-ms=500",
      "--expected-failures=suite/known.txt",
      "--manifest=suite/SHA256SUMS",
      `--stages=${STAGES}`,
    ];
    expect(problem(...words, `--oracle=${ORACLE}`)).toBeUndefined();
    expect(problem(...words, "--expected-ext=.expected")).toBeUndefined();
    expect(problem(...words, `--oracle=${SUBJECT}`)).toBe(SAME);
  });

  it("cuts the = form at the first equals sign", () => {
    const subject = '--subject=["node","bin/cc.mjs","--emit=js"]';
    const words = [subject, `--oracle=${ORACLE}`, "--corpus=a=b/*.tiny"];
    expect(problem(...words)).toBeUndefined();
  });

  it("gives undefined for a command that does not run invention-diff", () => {
    const commands = [
      ["node", "--test", "test/a.test.mjs"],
      ["make", "test", "TESTS=tests/test_e2e.c"],
      ["node", "bin/compare.mjs", "--subject", SUBJECT, "--oracle", SUBJECT],
      ["node", "scripts/ia.mjs", "invention-fuzz", "--oracle", ORACLE],
      [],
    ];
    for (const command of commands)
      expect(diffCommandProblem(command)).toBeUndefined();
  });

  it("finds the command word at the end of a path", () => {
    const command = ["node_modules/.bin/invention-diff", ...BASE];
    expect(diffCommandProblem(command)).toBe(wrong(ONE_REFERENCE));
    expect(diffCommandProblem(["bin/invention-diff"])).toBe(NO_SUBJECT);
  });

  it("skips words it does not know", () => {
    const words = ["--json", ...BASE, "extra", "--color=never", "--oracle"];
    expect(problem(...words, ORACLE, "--verbose")).toBeUndefined();
    expect(problem(...words, SUBJECT, "--verbose")).toBe(SAME);
  });

  it("takes only a word with two dashes for an option", () => {
    // -Subject is no spelling of --subject: the command refuses it.
    const rest = ["--corpus", CORPUS, "--oracle", ORACLE];
    expect(problem("-Subject", SUBJECT, ...rest)).toBe(NO_SUBJECT);
    expect(problem(`-Subject=${SUBJECT}`, ...rest)).toBe(NO_SUBJECT);
    expect(problem("--subject", SUBJECT, "-Corpus", CORPUS)).toBe(NO_CORPUS);
    expect(oracleRun("-TimeoutMs", "1e3", "-Stdin")).toBeUndefined();
  });

  it("takes a switch as a word with no value", () => {
    const words = ["--stdin", ...BASE, "--summary", "--oracle", ORACLE];
    expect(problem(...words)).toBeUndefined();
  });

  it("takes both spellings of the name of an option, as the command does", () => {
    const golden = [...BASE, "--expectedExt", ".expected"];
    const more = ["--timeoutMs", "500", "--expectedFailures=suite/known.txt"];
    expect(problem(...golden, ...more)).toBeUndefined();
    expect(problem(...golden, "--timeoutMs", "1e3")).toBe(NOT_WHOLE);
    expect(problem(...golden, "--expectedFailures=./")).toBe(
      wrong("--expected-failures must name a file"),
    );
  });

  it("lets the last use of an option win", () => {
    const twice = ["--oracle", SUBJECT, "--oracle", ORACLE];
    expect(problem(...BASE, ...twice)).toBeUndefined();
    expect(oracleRun("--oracle", SUBJECT)).toBe(SAME);
  });
});

describe("diffCommandProblem on a missing option or value", () => {
  it("refuses a run without a subject or without a corpus", () => {
    expect(problem("--oracle", ORACLE, "--corpus", CORPUS)).toBe(NO_SUBJECT);
    expect(problem()).toBe(NO_SUBJECT);
    expect(problem("--subject", SUBJECT, "--oracle", ORACLE)).toBe(NO_CORPUS);
  });

  it("reads only the words after the command word", () => {
    const before = ["node", "--subject", SUBJECT, "--corpus", CORPUS];
    const command = [...before, "scripts/ia.mjs", "invention-diff"];
    expect(diffCommandProblem(command)).toBe(NO_SUBJECT);
  });

  it("refuses an option with no value, in both forms", () => {
    expect(oracleRun("--manifest")).toBe(
      "test_command gives --manifest no value",
    );
    expect(problem(...BASE, "--oracle")).toBe(noValue("--oracle"));
    expect(oracleRun("--corpus=")).toBe(noValue("--corpus"));
    expect(goldenRun("--stages= ")).toBe(noValue("--stages"));
  });

  it("names the first option written when two have no value", () => {
    expect(oracleRun("--stages=", "--manifest")).toBe(noValue("--stages"));
  });

  it("takes the next word as the value, whatever it is", () => {
    const words = ["--subject", "--oracle", ORACLE, "--corpus", CORPUS];
    expect(problem(...words)).toBe(
      wrong("--subject must be a JSON array of strings"),
    );
  });

  it("refuses a time limit that is not a whole number", () => {
    for (const value of ["1e3", "0x10", "-5", "1.5", "ten", " 5", "5ms"])
      expect(oracleRun("--timeout-ms", value)).toBe(NOT_WHOLE);
    expect(oracleRun("--timeout-ms=1e3")).toBe(NOT_WHOLE);
    for (const value of ["500", "007", "3600000"])
      expect(oracleRun("--timeout-ms", value)).toBeUndefined();
  });
});

describe("diffCommandProblem on options that make no good run", () => {
  it("refuses both an oracle and an expected suffix, and neither", () => {
    expect(problem(...BASE)).toBe(
      "test_command's invention-diff options are wrong: give exactly one of --oracle and --expected-ext",
    );
    expect(goldenRun("--oracle", ORACLE)).toBe(wrong(ONE_REFERENCE));
  });

  it("gives the reason of the plan for options the command would refuse", () => {
    const suffix = [...BASE, "--expected-ext", ".exit"];
    expect(problem(...suffix)).toBe(wrong(EXIT_SUFFIX));
    expect(oracleRun("--stages", "[]")).toBe(
      wrong("--stages must be a JSON array of 1 to 16 stages"),
    );
    expect(oracleRun("--manifest", "./")).toBe(
      wrong("--manifest must name a file"),
    );
  });

  it("refuses an oracle that is the subject, word for word", () => {
    expect(problem(...BASE, "--oracle", SUBJECT)).toBe(SAME);
    const spaced = '[ "node", "bin/run-compiled.mjs" ]';
    expect(problem(...BASE, "--oracle", spaced)).toBe(SAME);
  });

  it("accepts an oracle that differs from the subject in one word", () => {
    const oracles = [
      '["node","bin/run-compiled.mjs","--reference"]',
      '["node"]',
      '["node","bin/Run-compiled.mjs"]',
    ];
    for (const oracle of oracles)
      expect(problem(...BASE, "--oracle", oracle)).toBeUndefined();
  });

  it("reports the first problem in the order of the checks", () => {
    expect(problem("--oracle")).toBe(NO_SUBJECT);
    expect(problem("--subject", SUBJECT, "--oracle")).toBe(NO_CORPUS);
    const late = oracleRun("--timeout-ms", "x", "--stages");
    expect(late).toBe(noValue("--stages"));
    const empty = ["--subject", "[]", "--corpus", CORPUS, "--oracle", "[]"];
    expect(problem(...empty, "--timeout-ms", "x")).toBe(NOT_WHOLE);
    expect(problem(...empty)).toBe(wrong(SUBJECT_RULE));
  });
});
