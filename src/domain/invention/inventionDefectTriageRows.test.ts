import { describe, expect, it } from "vitest";

import { defectId, defectRowSchema } from "./inventionDefects.js";
import type { TriagedCase } from "./inventionDefectTriage.js";
import {
  defectRowsOf,
  singleCaseCommand,
  stageOwner,
} from "./inventionDefectTriageRows.js";
import {
  INVENTION_LEDGER_FORMAT,
  inventionLedgerSchema,
  type InventionLedger,
} from "./inventionLedger.js";

const AT = "2026-11-27T10:00:00.000Z";
const DIGEST = "a".repeat(64);
const sources = [{ basis: "observed" as const, reference: "r" }];
const knowledge = { what_it_is: "x", what_it_does: "y", sources };

/** A passing build that recorded the files. */
const buildOf = (paths: readonly string[]) => ({
  build_id: 1,
  passed: true,
  attempts: 1,
  files: paths.map((path) => ({ path, sha256: DIGEST, loc: 5 })),
  test_files: [],
  loc: 5,
  test_command: ["make", "test"],
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids: [],
});

/** A buildable leaf that plans `files`; with `built`, its build recorded those files. */
const leaf = (node_id: string, files: string[], built: string[] = []) => ({
  node_id,
  title: `Node ${node_id}`,
  goal: "g",
  knowledge,
  decision: {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
    files,
  },
  build: built.length === 0 ? null : buildOf(built),
});

const ledgerOf = (...nodes: ReturnType<typeof leaf>[]): InventionLedger =>
  inventionLedgerSchema.parse({
    format: INVENTION_LEDGER_FORMAT,
    version: 1,
    name: "Compiler",
    revision: 1,
    nodes: Object.fromEntries(nodes.map((node) => [node.node_id, node])),
  });

const REA = ["node", "/opt/rea/scripts/ia.mjs", "invention-diff"];
const SUBJECT = ["--subject", '["sh","bin/run"]'];

describe("stageOwner", () => {
  const ledger = ledgerOf(
    leaf("1.1", ["src/parse.c", "src/parse.h", "tests/test_parse.c"]),
    leaf("1.2", ["src/pass_lower.c"]),
    leaf("1.1.1", ["src/Const-Fold.ts", "src/const_fold.test.ts"]),
    leaf("1.1.2", ["src/check.c"]),
    leaf("1.2.1", ["lib/check.h"]),
    leaf("1.2.2", ["src/back.c", "tests/test_emit.c"], ["src/emit_pass.c"]),
  );

  it("names the one node whose source file has the stage name as its base name", () => {
    expect(stageOwner(ledger, "parse")).toBe("1.1");
    expect(stageOwner(ledger, "back")).toBe("1.2.2");
  });

  it("counts a hyphen as an underscore and reads the file name in lower case", () => {
    expect(stageOwner(ledger, "const-fold")).toBe("1.1.1");
    expect(stageOwner(ledger, "const_fold")).toBe("1.1.1");
  });

  it("reads a file named pass_<stage> or <stage>_pass, planned or recorded", () => {
    expect(stageOwner(ledger, "lower")).toBe("1.2");
    expect(stageOwner(ledger, "emit")).toBe("1.2.2");
  });

  it("gives no owner when no node has such a source file", () => {
    expect(stageOwner(ledger, "link")).toBeUndefined();
    expect(stageOwner(ledger, "test_emit")).toBeUndefined();
    expect(stageOwner(ledger, "")).toBeUndefined();
    expect(stageOwner(ledger, "pass_")).toBeUndefined();
  });

  it("gives no owner when two nodes have such a file", () => {
    expect(stageOwner(ledger, "check")).toBeUndefined();
  });
});

describe("singleCaseCommand", () => {
  it("puts the case in place of the corpus and drops the list, the manifest and the summary", () => {
    const command = [
      ...REA,
      ...SUBJECT,
      "--corpus",
      "suite/**/*.c",
      "--expected-failures",
      "suite/known.txt",
      "--manifest",
      "suite/SHA256SUMS",
      "--summary",
      "--stdin",
      "--timeout-ms",
      "5000",
    ];
    expect(singleCaseCommand(command, "suite/a/b c.c")).toEqual([
      ...REA,
      ...SUBJECT,
      "--corpus",
      "suite/a/b c.c",
      "--stdin",
      "--timeout-ms",
      "5000",
    ]);
  });

  it("reads an option whose value is joined by an equals sign, in both spellings", () => {
    const command = [
      ...REA,
      "--corpus=suite/*.c",
      "--expectedFailures=known.txt",
      "--manifest=suite/SHA256SUMS",
      "--summary=true",
      "--expected-ext=.expected",
      ...SUBJECT,
    ];
    expect(singleCaseCommand(command, "suite/a.c")).toEqual([
      ...REA,
      "--corpus=suite/a.c",
      "--expected-ext=.expected",
      ...SUBJECT,
    ]);
  });

  it("takes the word after an option as its value, whatever that word is", () => {
    const command = [...REA, "--subject", "--summary", "--corpus", "c/*.c"];
    expect(singleCaseCommand(command, "c/a.c")).toEqual([
      ...REA,
      "--subject",
      "--summary",
      "--corpus",
      "c/a.c",
    ]);
  });

  it("leaves the words before the command word as they are and replaces every corpus", () => {
    const lead = ["env", "--corpus", "x", "rea", "invention-diff"];
    const command = [...lead, "--corpus", "a/*", "--corpus"];
    expect(singleCaseCommand(command, "a/1.c")).toEqual([
      ...lead,
      "--corpus",
      "a/1.c",
      "--corpus",
      "a/1.c",
    ]);
  });

  it("gives nothing for another command and for a command without a corpus", () => {
    expect(singleCaseCommand(["make", "test"], "a.c")).toBeUndefined();
    expect(singleCaseCommand([...REA, ...SUBJECT], "a.c")).toBeUndefined();
    expect(singleCaseCommand([], "a.c")).toBeUndefined();
  });

  it("gives nothing for a seed of the fuzzer and for a name a glob would read as a pattern", () => {
    const command = [...REA, ...SUBJECT, "--corpus", "suite/*.c"];
    expect(singleCaseCommand(command, "seed 7")).toBeUndefined();
    for (const name of ["a[1].c", "a*.c", "a?.c", "{a,b}.c", "a (1).c"])
      expect(singleCaseCommand(command, name)).toBeUndefined();
  });
});

describe("defectRowsOf", () => {
  const ledger = ledgerOf(leaf("1.2", ["src/lower.c"]));
  const command = [...REA, ...SUBJECT, "--corpus", "suite/*.c", "--summary"];
  const staged: TriagedCase = {
    case: "suite/a.c",
    kind: "exit",
    reason: "exit codes differ",
    stage: "lower",
  };
  const seed: TriagedCase = {
    case: "seed 7",
    kind: "output",
    reason: "first difference at line 1",
    stage: "emit",
    input: "corpus/regressions/seed-7.c",
    reduced: "corpus/regressions/seed-7.min.c",
  };

  it("makes open rows with the id, the node, the owner of the stage and the command of the case", () => {
    const found = { finder: "diff" as const, at: AT, node_id: "1", command };
    const rows = defectRowsOf([staged, seed], { ...found, ledger });
    expect(rows).toEqual([
      {
        at: AT,
        id: defectId("diff", "suite/a.c"),
        state: "open",
        finder: "diff",
        ...staged,
        node_id: "1",
        owner: "1.2",
        command: [...REA, ...SUBJECT, "--corpus", "suite/a.c"],
      },
      {
        at: AT,
        id: defectId("diff", "seed 7"),
        state: "open",
        finder: "diff",
        ...seed,
        node_id: "1",
      },
    ]);
    for (const row of rows) expect(defectRowSchema.parse(row)).toEqual(row);
  });

  it("makes bare rows without a node, a command and a ledger", () => {
    const rows = defectRowsOf([staged], { finder: "fuzz", at: AT });
    expect(rows).toEqual([
      {
        at: AT,
        id: defectId("fuzz", "suite/a.c"),
        state: "open",
        finder: "fuzz",
        ...staged,
      },
    ]);
    expect(defectRowsOf([], { finder: "fuzz", at: AT })).toEqual([]);
  });

  it("cuts a long reason and leaves out extras that fit no row", () => {
    const long: TriagedCase = {
      case: "a.c",
      kind: "generator",
      reason: "r".repeat(500),
      stage: "s".repeat(65),
      input: "saved.c",
    };
    const found = { finder: "fuzz" as const, at: AT, node_id: "1" };
    const [row] = defectRowsOf([long], found);
    expect(row?.reason).toHaveLength(400);
    expect(row?.kind).toBe("generator");
    expect(row?.node_id).toBe("1");
    expect(row).not.toHaveProperty("stage");
    expect(row).not.toHaveProperty("input");
  });

  it("leaves out a case that fits no row and keeps the others", () => {
    const endless = { ...staged, case: `${"d/".repeat(600)}a.c` };
    const blank = { ...staged, case: "  " };
    const rows = defectRowsOf([endless, staged, blank], {
      finder: "diff",
      at: AT,
    });
    expect(rows.map((row) => row.case)).toEqual(["suite/a.c"]);
  });
});
