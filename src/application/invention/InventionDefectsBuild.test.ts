import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { DefectRow } from "../../domain/invention/inventionDefects.js";
import {
  compareRuns,
  formatDiffReport,
  type DiffRun,
} from "../../domain/invention/inventionDiff.js";
import {
  formatFuzzReport,
  fuzzOutcome,
} from "../../domain/invention/inventionFuzz.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { err, ok } from "../../domain/result.js";
import type { DefectContext } from "./InventionDefects.js";
import { recordBuildDefects } from "./InventionDefectsBuild.js";

const WS = "/work/space";
const AT = "2026-11-27T10:00:00.000Z";
const now = () => new Date(AT);
const HEAD = ["rea", "invention-diff", "--corpus"];
/** A run that failed; each test adds the node and the output. */
const FAILED = { workspace: WS, passed: false };

const run = (stdout: string): DiffRun => ({
  code: 0,
  stdout,
  timedOut: false,
});
const PASS = run("ok\n");
const WRONG = run("no\n");

/** The report of a plain differential run of ten cases in which the named files fail. */
const diffReport = (...files: string[]): string => {
  const reason = compareRuns(WRONG, PASS) ?? "";
  const mismatches = files.map((file) => ({
    file,
    reason,
    subject: WRONG,
    oracle: PASS,
  }));
  return formatDiffReport(mismatches, 10);
};

/** The report of a fuzz run of ten seeds in which seed 7 fails. */
const fuzzReport = (): string => {
  const outcome = fuzzOutcome(7, WRONG, PASS);
  if (outcome.kind === "match") throw new Error("seed 7 matches");
  return formatFuzzReport([{ outcome }], 10);
};

/** Split 1 was built with one command and decided with another; split 1.1 is decided only; 1.2 has no command. */
const LEDGER = {
  nodes: {
    "1": {
      node_id: "1",
      decision: { kind: "split", test_command: [...HEAD, "old/*.c"] },
      build: { test_command: [...HEAD, "suite/*.c"] },
    },
    "1.1": {
      node_id: "1.1",
      decision: { kind: "split", test_command: [...HEAD, "unit/*.c"] },
      build: null,
    },
    "1.2": { node_id: "1.2", decision: { kind: "atomic_fact" }, build: null },
  },
} as unknown as InventionLedger;

type Port = "append" | "ledger";

/** `list: false` leaves the defect ports out; `fail` names the ports that refuse. */
interface Options {
  readonly list?: boolean;
  readonly fail?: readonly Port[];
}

const refusal = (userMessage: string) =>
  err(new AnalysisInputError("test", { userMessage }));

/** A store that keeps the defect list in memory and counts the reads of the list and of the ledger. */
const setup = (options: Options = {}) => {
  const rows: DefectRow[] = [];
  const calls = { list: 0, ledger: 0 };
  const fails = (port: Port) => options.fail?.includes(port) === true;
  const store = {
    read: async () => {
      calls.ledger += 1;
      return fails("ledger") ? refusal("ledger gone") : ok(LEDGER);
    },
    ...(options.list !== false && {
      appendDefects: async (_ws: string, added: readonly DefectRow[]) => {
        if (fails("append")) return refusal("Cannot append: EACCES");
        rows.push(...added);
        return ok(null);
      },
      readDefects: async () => {
        calls.list += 1;
        return ok({ rows: [...rows] });
      },
    }),
  };
  const context = { store } as unknown as DefectContext;
  return { context, rows, calls };
};

/** What the rows say, one entry per row. */
const told = (rows: readonly DefectRow[]) =>
  rows.map((row) => [row.finder, row.case, row.state, row.node_id]);

describe("recordBuildDefects after a failed run", () => {
  it("records the failing cases of a differential run with the command of each case", async () => {
    const { context, rows } = setup();
    const failed = {
      ...FAILED,
      node_id: "1",
      command: [...HEAD, "c/*.c"],
      output: diffReport("c/a.c", "c/b.c"),
    };
    expect(await recordBuildDefects(context, failed, now)).toBeUndefined();
    expect(told(rows)).toEqual([
      ["diff", "c/a.c", "open", "1"],
      ["diff", "c/b.c", "open", "1"],
    ]);
    expect(rows.map((row) => row.command)).toEqual([
      [...HEAD, "c/a.c"],
      [...HEAD, "c/b.c"],
    ]);
    expect(rows.every((row) => row.at === AT)).toBe(true);
  });

  it("takes the node's command from its recorded build, else from its decision", async () => {
    const { context, rows } = setup();
    const found = [
      ["1", "a.c"],
      ["1.1", "b.c"],
      ["1.2", "c.c"],
      ["1.2.2", "d.c"],
    ] as const;
    for (const [node_id, file] of found) {
      const failed = { ...FAILED, node_id, output: diffReport(file) };
      await recordBuildDefects(context, failed, now);
    }
    expect(rows.map((row) => [row.node_id, row.command])).toEqual([
      ["1", [...HEAD, "a.c"]],
      ["1.1", [...HEAD, "b.c"]],
      ["1.2", undefined],
      ["1.2.2", undefined],
    ]);
  });

  it("records a row without a command when the ledger cannot be read", async () => {
    const { context, rows } = setup({ fail: ["ledger"] });
    const failed = { ...FAILED, node_id: "1", output: diffReport("a.c") };
    expect(await recordBuildDefects(context, failed, now)).toBeUndefined();
    expect(told(rows)).toEqual([["diff", "a.c", "open", "1"]]);
    expect(rows[0]).not.toHaveProperty("command");
  });

  it("records a fuzz report under the fuzzer", async () => {
    const { context, rows } = setup();
    const failed = { ...FAILED, node_id: "1.1", output: fuzzReport() };
    await recordBuildDefects(context, failed, now);
    expect(told(rows)).toEqual([["fuzz", "seed 7", "open", "1.1"]]);
    expect(rows[0]).not.toHaveProperty("command");
  });

  it("records the cases of a run without a node, such as the whole suite", async () => {
    const { context, rows, calls } = setup();
    const suite = { ...FAILED, output: diffReport("a.c") };
    expect(await recordBuildDefects(context, suite, now)).toBeUndefined();
    expect(told(rows)).toEqual([["diff", "a.c", "open", undefined]]);
    expect(calls.ledger).toBe(0);
  });

  it("does nothing for an output that is no report and for a run without output", async () => {
    const { context, rows, calls } = setup();
    const failed = { ...FAILED, node_id: "1" };
    const output = "FAIL src/a.test.ts > adds\nmake: *** [test] Error 1";
    await recordBuildDefects(context, { ...failed, output }, now);
    await recordBuildDefects(context, failed, now);
    expect(rows).toEqual([]);
    expect(calls).toEqual({ list: 0, ledger: 0 });
  });
});

describe("recordBuildDefects after a passing run", () => {
  it("closes the defects that the node's test found, and no other node's", async () => {
    const { context, rows } = setup();
    const first = { ...FAILED, node_id: "1", output: diffReport("a.c") };
    const other = { ...FAILED, node_id: "1.1", output: diffReport("b.c") };
    await recordBuildDefects(context, first, now);
    await recordBuildDefects(context, other, now);
    const passed = { workspace: WS, passed: true, node_id: "1" };
    expect(await recordBuildDefects(context, passed, now)).toBeUndefined();
    expect(told(rows)).toEqual([
      ["diff", "a.c", "open", "1"],
      ["diff", "b.c", "open", "1.1"],
      ["diff", "a.c", "closed", "1"],
    ]);
    expect(rows[2]?.note).toBe("passes now");
  });

  it("closes nothing for a passing run without a node", async () => {
    const { context, rows, calls } = setup();
    const loose = { ...FAILED, output: diffReport("a.c") };
    await recordBuildDefects(context, loose, now);
    const before = { ...calls };
    await recordBuildDefects(context, { workspace: WS, passed: true }, now);
    expect(told(rows)).toEqual([["diff", "a.c", "open", undefined]]);
    expect(calls).toEqual(before);
  });
});

describe("recordBuildDefects and the store", () => {
  const failed = { ...FAILED, output: diffReport("a.c") };

  it("does nothing for a store that keeps no defect list", async () => {
    const { context, calls } = setup({ list: false });
    const passed = { workspace: WS, passed: true, node_id: "1" };
    expect(await recordBuildDefects(context, failed, now)).toBeUndefined();
    expect(await recordBuildDefects(context, passed, now)).toBeUndefined();
    expect(calls).toEqual({ list: 0, ledger: 0 });
  });

  it("says why the list could not be kept, and does not fail", async () => {
    const { context, rows } = setup({ fail: ["append"] });
    expect(await recordBuildDefects(context, failed, now)).toBe(
      "The defect list could not be updated (Cannot append: EACCES), so .ia/defects.jsonl misses this run.",
    );
    expect(rows).toEqual([]);
  });

  it("stamps the current time when no clock is given", async () => {
    const { context, rows } = setup();
    await recordBuildDefects(context, failed);
    const at = Date.parse(rows[0]?.at ?? "");
    expect(Math.abs(Date.now() - at)).toBeLessThan(60_000);
  });
});
