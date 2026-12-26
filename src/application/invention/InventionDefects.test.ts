import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  defectId,
  type DefectRow,
} from "../../domain/invention/inventionDefects.js";
import {
  compareRuns,
  formatDiffReport,
  type DiffMismatch,
  type DiffRun,
} from "../../domain/invention/inventionDiff.js";
import { stageLine } from "../../domain/invention/inventionDiffStages.js";
import { formatSuiteReport } from "../../domain/invention/inventionDiffSuiteReport.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { err, ok } from "../../domain/result.js";
import {
  closeNodeDefects,
  openDefectGroups,
  recordDefects,
  settleDefects,
  type DefectContext,
} from "./InventionDefects.js";

const WS = "/work/space";
const AT = "2026-11-27T10:00:00.000Z";
const LATER = "2026-11-27T11:00:00.000Z";
const now = () => new Date(AT);
const later = () => new Date(LATER);
/** Where the reports of these tests come from: the differential test of node 1. */
const NODE = { workspace: WS, finder: "diff" as const, node_id: "1" };
const HEAD = ["rea", "invention-diff", "--corpus"];

const run = (stdout: string): DiffRun => ({
  code: 0,
  stdout,
  timedOut: false,
});
const PASS = run("ok\n");
const WRONG = run("no\n");
/** The reason the differential runner gives for the two runs; it is not typed by hand. */
const REASON = compareRuns(WRONG, PASS) ?? "";

const failing = (file: string): DiffMismatch => ({
  file,
  reason: REASON,
  subject: WRONG,
  oracle: PASS,
});

/** The report of a plain run of ten cases in which the named files fail: complete for up to five. */
const report = (...files: string[]): string => {
  const mismatches = files.map((file) => failing(file));
  return formatDiffReport(mismatches, 10);
};

/** The report of a suite run of three cases in which one file fails at a stage. */
const stagedReport = (file: string, stage: string): string => {
  const line = stageLine([{ name: stage, reason: REASON }]);
  const verdicts = {
    total: 3,
    matched: 2,
    failures: [failing(file)],
    expectedFailures: [],
    unexpectedPasses: [],
    staleEntries: [],
  };
  const stageLines = new Map([[file, line]]);
  return formatSuiteReport({ verdicts, reference: "oracle", stageLines }).text;
};

/** The open row that a report of node 1 gives for a file. */
const row = (path: string, patch: Partial<DefectRow> = {}): DefectRow => ({
  at: AT,
  id: defectId("diff", path),
  state: "open",
  finder: "diff",
  case: path,
  kind: "output",
  reason: REASON,
  node_id: "1",
  ...patch,
});

const idOf = (path: string): string => defectId("diff", path);

const names = (rows: readonly DefectRow[]): string[] =>
  rows.map((each) => each.case);

/** A ledger in which leaf 1.2 plans `src/lower.c`. */
const LEDGER = {
  nodes: {
    "1.2": {
      node_id: "1.2",
      decision: { kind: "buildable", files: ["src/lower.c"] },
      build: null,
    },
  },
} as unknown as InventionLedger;

type Port = "read" | "append" | "ledger";

/** `list: false` leaves the defect ports out; `fail` names the ports that refuse. */
interface Options {
  readonly list?: boolean;
  readonly fail?: readonly Port[];
}

const refusal = (userMessage: string) =>
  err(new AnalysisInputError("test", { userMessage }));

/** A store that keeps the defect list in memory and counts the reads of the ledger. */
const setup = (options: Options = {}) => {
  const rows: DefectRow[] = [];
  const batches: DefectRow[][] = [];
  const calls = { ledger: 0 };
  const fails = (port: Port) => options.fail?.includes(port) === true;
  const store = {
    read: async () => {
      calls.ledger += 1;
      return fails("ledger") ? refusal("ledger gone") : ok(LEDGER);
    },
    ...(options.list !== false && {
      appendDefects: async (_ws: string, added: readonly DefectRow[]) => {
        if (fails("append")) return refusal("Cannot append: EACCES");
        batches.push([...added]);
        rows.push(...added);
        return ok(null);
      },
      readDefects: async () =>
        fails("read") ? refusal("Cannot read: EIO") : ok({ rows: [...rows] }),
    }),
  };
  const context = { store } as unknown as DefectContext;
  return { context, rows, batches, calls };
};

/** Record a report of node 1 and give what it changed. */
const record = async (
  context: DefectContext,
  text: string,
  clock: () => Date = now,
) => {
  const found = { ...NODE, report: text };
  const result = await recordDefects(context, found, clock);
  if (!result.ok) throw result.error;
  return result.value;
};

const openCases = async (context: DefectContext): Promise<string[]> => {
  const groups = await openDefectGroups(context, WS, "test");
  return names(groups.flatMap((group) => group.cases)).sort();
};

describe("recordDefects", () => {
  it("adds an open row for each failing case, with the node and the command of the case", async () => {
    const { context, batches } = setup();
    const text = report("suite/a.c", "suite/b.c");
    const found = { ...NODE, report: text, command: [...HEAD, "suite/*.c"] };
    const result = await recordDefects(context, found, now);
    if (!result.ok) throw result.error;
    expect(result.value).toEqual({
      added: [
        row("suite/a.c", { command: [...HEAD, "suite/a.c"] }),
        row("suite/b.c", { command: [...HEAD, "suite/b.c"] }),
      ],
      closed: [],
    });
    expect(batches).toEqual([result.value.added]);
    expect(await openCases(context)).toEqual(["suite/a.c", "suite/b.c"]);
  });

  it("adds nothing when the same report comes again", async () => {
    const { context, batches } = setup();
    await record(context, report("a.c", "b.c"));
    const again = await record(context, report("a.c", "b.c"), later);
    expect(again).toEqual({ added: [], closed: [] });
    expect(batches).toHaveLength(1);
  });

  it("adds only the new case of a later report", async () => {
    const { context } = setup();
    await record(context, report("a.c"));
    const next = await record(context, report("a.c", "c.c"), later);
    expect(next).toEqual({ added: [row("c.c", { at: LATER })], closed: [] });
  });

  it("closes the defect that a complete report no longer names", async () => {
    const { context, batches } = setup();
    await record(context, report("a.c", "b.c"));
    const next = await record(context, report("a.c"), later);
    const closed = { state: "closed", at: LATER, note: "passes now" } as const;
    expect(next).toEqual({ added: [], closed: [idOf("b.c")] });
    expect(batches[1]).toEqual([row("b.c", closed)]);
    expect(await openCases(context)).toEqual(["a.c"]);
  });

  it("closes nothing for a report that is not complete", async () => {
    const { context, batches } = setup();
    await record(context, report("a.c", "b.c"));
    const lines = report("a.c").split("\n");
    const cut = await record(context, lines.slice(0, -1).join("\n"), later);
    expect(cut).toEqual({ added: [], closed: [] });
    // A plain run prints five of its six failing cases: b.c may be the sixth.
    const six = report("a.c", "c.c", "d.c", "e.c", "f.c", "g.c");
    const partial = await record(context, six, later);
    expect(names(partial.added)).toEqual(["c.c", "d.c", "e.c", "f.c"]);
    expect(partial.closed).toEqual([]);
    expect(batches).toHaveLength(2);
  });

  it("closes nothing for a report without a node, of another node or of another finder", async () => {
    const { context } = setup();
    await record(context, report("a.c", "b.c"));
    const loose = { workspace: WS, report: report("a.c") };
    const diff = { ...loose, finder: "diff" as const };
    const fuzz = { ...loose, finder: "fuzz" as const, node_id: "1" };
    const results = [
      await recordDefects(context, diff, later),
      await recordDefects(context, { ...diff, node_id: "1.1" }, later),
      await recordDefects(context, fuzz, later),
    ];
    for (const result of results)
      expect(result.ok && result.value.closed).toEqual([]);
    // The fuzz report opened its own defect for a.c: the finder is part of the id.
    expect(await openCases(context)).toEqual(["a.c", "a.c", "b.c"]);
  });

  it("opens a repaired defect again when it still fails and closes one that passes", async () => {
    const { context, rows } = setup();
    await record(context, report("a.c", "b.c"));
    const ids = [idOf("a.c"), idOf("b.c")];
    const repaired = { workspace: WS, ids, state: "repaired" as const };
    expect(await settleDefects(context, repaired, now)).toEqual(ok(2));
    expect(await openCases(context)).toEqual([]);
    const next = await record(context, report("a.c"), later);
    expect(next.added).toEqual([row("a.c", { at: LATER })]);
    expect(next.closed).toEqual([idOf("b.c")]);
    expect(rows.at(-1)).toMatchObject({ case: "b.c", state: "closed" });
    expect(await openCases(context)).toEqual(["a.c"]);
  });
});

describe("recordDefects and the ledger", () => {
  it("names the leaf that owns the stage, and reads the ledger only for a stage", async () => {
    const { context, calls } = setup();
    const staged = await record(context, stagedReport("a.c", "lower"));
    const owned = row("a.c", { stage: "lower", owner: "1.2" });
    expect(staged.added).toEqual([owned]);
    expect(calls.ledger).toBe(1);
    await record(context, report("b.c"));
    expect(calls.ledger).toBe(1);
  });

  it("gives no owner for a stage that no leaf owns, and none when the ledger cannot be read", async () => {
    const unowned = await record(setup().context, stagedReport("a.c", "emit"));
    expect(unowned.added).toEqual([row("a.c", { stage: "emit" })]);
    const { context } = setup({ fail: ["ledger"] });
    const unread = await record(context, stagedReport("a.c", "lower"));
    expect(unread.added).toEqual([row("a.c", { stage: "lower" })]);
  });
});

describe("recordDefects on a store that cannot keep the list", () => {
  const found = { ...NODE, report: report("a.c") };

  it("refuses a store that keeps no defect list", async () => {
    const { context } = setup({ list: false });
    const result = await recordDefects(context, found, now);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBeInstanceOf(AnalysisInputError);
    expect(result.error).toMatchObject({
      userMessage: "This store keeps no defect list.",
      conformsToInputContract: true,
    });
    const ids = [idOf("a.c")];
    const change = { workspace: WS, ids, state: "closed" as const };
    const settled = await settleDefects(context, change);
    expect(settled.ok).toBe(false);
  });

  it("returns the error of a list that cannot be read or appended to", async () => {
    for (const port of ["read", "append"] as const) {
      const { context, rows } = setup({ fail: [port] });
      const result = await recordDefects(context, found, now);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.userMessage).toContain("Cannot");
      expect(rows).toEqual([]);
    }
  });
});

describe("openDefectGroups", () => {
  it("groups the open defects of the list, the largest group first", async () => {
    const { context } = setup();
    const text = stagedReport("x.c", "lower");
    const staged = { ...NODE, node_id: "1.1", report: text };
    await recordDefects(context, staged, now);
    await record(context, report("b.c", "a.c"));
    const groups = await openDefectGroups(context, WS, "test");
    const cases = groups.map((group) => names(group.cases));
    expect(cases).toEqual([["a.c", "b.c"], ["x.c"]]);
    expect(groups[1]).toMatchObject({ stage: "lower", owner: "1.2" });
  });

  it("is empty for a store without a list and after a failed read", async () => {
    const none = setup({ list: false }).context;
    const unread = setup({ fail: ["read"] }).context;
    expect(await openDefectGroups(none, WS, "test")).toEqual([]);
    expect(await openDefectGroups(unread, WS, "test")).toEqual([]);
  });
});

describe("settleDefects", () => {
  it("appends a settled row for each id that is open and counts only those", async () => {
    const { context, batches } = setup();
    await record(context, report("a.c", "b.c", "c.c"));
    const ids = [idOf("a.c"), idOf("c.c"), "0".repeat(16)];
    const settled = { state: "refused", note: "gave up" } as const;
    const change = { workspace: WS, ids, ...settled };
    expect(await settleDefects(context, change, later)).toEqual(ok(2));
    expect(batches[1]).toEqual([
      row("a.c", { ...settled, at: LATER }),
      row("c.c", { ...settled, at: LATER }),
    ]);
    expect(await openCases(context)).toEqual(["b.c"]);
    expect(await settleDefects(context, change, later)).toEqual(ok(0));
    expect(batches).toHaveLength(2);
  });

  it("stamps the current time when no clock is given", async () => {
    const { context, rows } = setup();
    await record(context, report("a.c"));
    const ids = [idOf("a.c")];
    const change = { workspace: WS, ids, state: "closed" as const };
    expect(await settleDefects(context, change)).toEqual(ok(1));
    const at = Date.parse(rows.at(-1)?.at ?? "");
    expect(Math.abs(Date.now() - at)).toBeLessThan(60_000);
    expect(rows.at(-1)).not.toHaveProperty("note");
  });
});

describe("closeNodeDefects", () => {
  it("closes every defect of the node that is not closed, and no other", async () => {
    const { context, rows } = setup();
    await record(context, report("a.c", "b.c"));
    const other = { ...NODE, node_id: "1.1", report: report("c.c") };
    await recordDefects(context, other, now);
    const ids = [idOf("a.c")];
    const refused = { workspace: WS, ids, state: "refused" as const };
    await settleDefects(context, refused, now);
    const passed = { workspace: WS, node_id: "1" };
    expect(await closeNodeDefects(context, passed, later)).toEqual(ok(2));
    const last = rows.slice(-2);
    expect(last.map((each) => [each.case, each.state, each.note])).toEqual([
      ["a.c", "closed", "passes now"],
      ["b.c", "closed", "passes now"],
    ]);
    expect(await openCases(context)).toEqual(["c.c"]);
    expect(await closeNodeDefects(context, passed, later)).toEqual(ok(0));
  });
});
