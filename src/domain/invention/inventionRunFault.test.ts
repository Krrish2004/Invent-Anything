import { describe, expect, it } from "vitest";

import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../analysisErrorCore.js";
import type { JsonValue } from "../jsonValue.js";
import { testNotRunIssue } from "./inventionDecisionFault.js";
import {
  detailOf,
  refusalFault,
  RUN_FAULT_CLASSES,
  runFaultSchema,
  stalledNote,
  stalledNotes,
  stalledOf,
  stalledSchema,
  stallToWaitOut,
  waitMs,
  type RunFault,
  type Stalled,
} from "./inventionRunFault.js";

const OP = "submit_invention_build";
const AT = "2026-11-27T15:00:00.000Z";
const NOW = new Date("2026-11-27T10:00:00.000Z");
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const CLASSES = [...RUN_FAULT_CLASSES];
const MARKS = [
  ["memory_short", "host_short"],
  ["sandbox_refused", "host_short"],
  ["host_short", "host_short"],
  ["child_limit", "host_short"],
  ["ledger_locked", "workspace_busy"],
  ["flaky_test", "flaky_test"],
];
const BUSY_RULES = [
  "decomposition_open",
  "upstream_changed",
  "upstream_incomplete",
  "claimed_elsewhere",
  "stale_revision",
];
const DECISION_RULES = [
  "undeclared_dependency",
  "tree_order",
  "no_source_files",
];

type Row = Parameters<typeof stalledNotes>[0][number];

const valid = (value: unknown): boolean =>
  runFaultSchema.safeParse(value).success;
const validMark = (value: unknown): boolean =>
  stalledSchema.safeParse(value).success;

/** A refusal whose one issue carries `observed`, as the gates and adapters mark theirs. */
const marked = (observed: JsonValue, userMessage?: string) =>
  new AnalysisInputError(
    OP,
    {
      ...(userMessage !== undefined && { userMessage }),
      conformsToInputContract: true,
    },
    [{ path: ["workspace"], reason: "invalid_value", observed }],
  );

/** A rule refusal, written out as `violationError` of InventionServiceSupport.ts makes it. */
const violated = (rule: string, message: string) =>
  new AnalysisInputError(
    OP,
    { userMessage: message, conformsToInputContract: true },
    [
      {
        path: ["node_id"],
        reason: "invalid_value",
        observed: { rule, node_id: "1.2" },
      },
    ],
  );

/** A stalled mark of a provider limit that resets so many minutes after `NOW`. */
const limit = (minutes: number): Stalled => ({
  class: "provider_limit",
  retry_at: new Date(NOW.getTime() + minutes * MINUTE_MS).toISOString(),
});

describe("runFaultSchema", () => {
  it("accepts a class alone and a class with a retry time and a detail", () => {
    expect(valid({ class: "host_short" })).toBe(true);
    const full = { class: "provider_limit", retry_at: AT, detail: "limit" };
    expect(runFaultSchema.parse(full)).toStrictEqual(full);
    const offset = "2026-11-27T20:30:00+05:30";
    expect(valid({ class: "provider_limit", retry_at: offset })).toBe(true);
    expect(valid({ class: "host_short", detail: "x".repeat(400) })).toBe(true);
  });

  it("refuses another class, another key, a time without a zone and a long detail", () => {
    const bad = [
      { class: "planner_fault" },
      { class: "host_short", node_id: "1" },
      { class: "provider_limit", retry_at: "2026-11-27T15:00:00" },
      { class: "provider_limit", retry_at: "3pm" },
      { class: "provider_error", detail: "x".repeat(401) },
      {},
    ];
    for (const value of bad)
      expect(valid(value), JSON.stringify(value)).toBe(false);
  });

  it("keeps a stalled mark to the class and the retry time", () => {
    const mark = { class: "provider_limit", retry_at: AT };
    expect(stalledSchema.parse(mark)).toStrictEqual(mark);
    expect(validMark({ class: "flaky_test" })).toBe(true);
    expect(validMark({ ...mark, detail: "x" })).toBe(false);
    expect(validMark({ retry_at: AT })).toBe(false);
  });
});

describe("detailOf", () => {
  it("keeps 400 characters and cuts longer text with an ellipsis", () => {
    expect(detailOf("x".repeat(400))).toBe("x".repeat(400));
    const cut = detailOf("x".repeat(401));
    expect(cut).toHaveLength(400);
    expect(cut.endsWith("…")).toBe(true);
    expect(valid({ class: "host_short", detail: cut })).toBe(true);
  });
});

describe("refusalFault", () => {
  it.each(MARKS)("reads the mark %s as %s", (fault, kind) => {
    expect(refusalFault(marked({ fault }, "why"))).toStrictEqual({
      class: kind,
      detail: "why",
    });
  });

  it.each(BUSY_RULES)("reads the rule %s as a busy workspace", (rule) => {
    const message = `Node 1.2 was refused by ${rule}.`;
    expect(refusalFault(violated(rule, message))).toStrictEqual({
      class: "workspace_busy",
      detail: message,
    });
  });

  it("reads the process gate's refusal as a short machine and keeps its message", () => {
    const message =
      "Only 1 MiB of memory is available. Memory stayed under the floor for 300 s with nothing of IA running, so IA did not start the process.";
    const refusal = new AnalysisInputError(
      OP,
      {
        userMessage: message,
        remediationAction: "Close other programs, then repeat the same call.",
        conformsToInputContract: true,
      },
      [
        {
          path: ["workspace"],
          reason: "invalid_value",
          observed: { fault: "memory_short" },
        },
      ],
    );
    expect(refusalFault(refusal)).toStrictEqual({
      class: "host_short",
      detail: message,
    });
  });

  it("cuts the detail to 400 characters and leaves it out without a message", () => {
    const locked = marked({ fault: "ledger_locked" }, "x".repeat(900));
    const long = refusalFault(locked);
    expect(long?.detail).toHaveLength(400);
    expect(valid(long)).toBe(true);
    expect(refusalFault(marked({ fault: "ledger_locked" }))).toStrictEqual({
      class: "workspace_busy",
    });
  });

  it("finds the mark on any issue, and reads the fault before the rule", () => {
    const second = new AnalysisInputError(OP, {}, [
      { path: ["files"], reason: "invalid_value" },
      { path: [], reason: "invalid_value", observed: { fault: "host_short" } },
    ]);
    expect(refusalFault(second)).toStrictEqual({ class: "host_short" });
    const both = marked({ fault: "flaky_test", rule: "stale_revision" });
    expect(refusalFault(both)).toStrictEqual({ class: "flaky_test" });
    const ruleOnly = marked({ fault: "other_mark", rule: "stale_revision" });
    expect(refusalFault(ruleOnly)).toStrictEqual({ class: "workspace_busy" });
  });

  it("is undefined for a decision fault", () => {
    const notRun = new AnalysisInputError(OP, {}, [testNotRunIssue]);
    expect(refusalFault(notRun)).toBeUndefined();
    for (const rule of DECISION_RULES) {
      const refusal = violated(rule, "decide again");
      expect(refusalFault(refusal), rule).toBeUndefined();
    }
  });

  it("is undefined for a plain refusal and for other errors", () => {
    expect(refusalFault(new AnalysisInputError(OP))).toBeUndefined();
    const worded = new AnalysisInputError(OP, { userMessage: "rate limit" });
    expect(refusalFault(worded)).toBeUndefined();
    expect(refusalFault(violated("tests_not_red", "weak"))).toBeUndefined();
    expect(refusalFault(violated("files_required", "none"))).toBeUndefined();
    expect(refusalFault(new AnalysisCancelledError(OP))).toBeUndefined();
  });

  it("is undefined for marks that are no strings of the table", () => {
    const strange: JsonValue[] = [
      { fault: "constructor" },
      { rule: "toString" },
      { fault: 7, rule: true },
      { fault: null },
      ["memory_short"],
      "memory_short",
      null,
      {},
    ];
    for (const observed of strange) {
      const fault = refusalFault(marked(observed));
      expect(fault, JSON.stringify(observed)).toBeUndefined();
    }
  });
});

describe("stalledNote", () => {
  const what: Record<RunFault["class"], string> = {
    provider_limit: "the model provider is at its limit",
    provider_error: "the model provider answered with an error",
    workspace_busy: "the workspace changed under this run",
    host_short: "the machine is short of memory or disk",
    flaky_test: "its test passes and fails on unchanged files",
  };

  it.each(CLASSES)("words a %s stall, with a time and without", (kind) => {
    const opening = `Node 1.2: ${what[kind]}; nothing was counted against the node and its files stay.`;
    expect(stalledNote("1.2", { class: kind })).toBe(
      `${opening} Fix the cause, then repeat this call.`,
    );
    expect(stalledNote("1.2", { class: kind, retry_at: AT })).toBe(
      `${opening} Repeat this call after ${AT}.`,
    );
  });

  it("pins both sentences word for word", () => {
    expect(stalledNote("1", { class: "provider_limit", retry_at: AT })).toBe(
      "Node 1: the model provider is at its limit; nothing was counted against the node and its files stay. Repeat this call after 2026-11-27T15:00:00.000Z.",
    );
    expect(stalledNote("1.1.2", { class: "flaky_test", detail: "x" })).toBe(
      "Node 1.1.2: its test passes and fails on unchanged files; nothing was counted against the node and its files stay. Fix the cause, then repeat this call.",
    );
  });
});

describe("stalled rows", () => {
  it("marks a row with the class and the retry time, never the detail", () => {
    const fault = { class: "provider_limit", retry_at: AT, detail: "limit" };
    expect(stalledOf(runFaultSchema.parse(fault))).toStrictEqual({
      class: "provider_limit",
      retry_at: AT,
    });
    expect(stalledOf({ class: "host_short", detail: "disk" })).toStrictEqual({
      class: "host_short",
    });
    expect(validMark(stalledOf(limit(5)))).toBe(true);
  });

  it("notes each stalled row, in row order", () => {
    const rows: Row[] = [
      { node_id: "1.1" },
      { node_id: "1.2", stalled: { class: "host_short" } },
      { node_id: "1.2.1", not_started: true },
      { node_id: "1.1.2", stalled: limit(5) },
    ];
    expect(stalledNotes(rows)).toEqual([
      stalledNote("1.2", { class: "host_short" }),
      stalledNote("1.1.2", limit(5)),
    ]);
    expect(stalledNotes([{ node_id: "1" }])).toEqual([]);
  });

  it("waits out the latest retry time among the stalled rows", () => {
    const rows: Row[] = [
      { node_id: "1.1", stalled: limit(30) },
      { node_id: "1.2", stalled: limit(90) },
      { node_id: "1.2.1" },
      { node_id: "1.1.2", stalled: limit(60) },
    ];
    expect(stallToWaitOut(rows)).toStrictEqual(limit(90));
    expect(stallToWaitOut(rows.toReversed())).toStrictEqual(limit(90));
  });

  it("compares retry times as times, not as text", () => {
    const later = "2026-11-27T10:00:00-08:00";
    expect(Date.parse(later)).toBeGreaterThan(Date.parse(AT));
    const rows: Row[] = [
      { node_id: "1.1", stalled: { class: "provider_limit", retry_at: later } },
      { node_id: "1.2", stalled: { class: "provider_limit", retry_at: AT } },
    ];
    expect(stallToWaitOut(rows)?.retry_at).toBe(later);
  });

  it("has nothing to wait out when waiting cannot help", () => {
    expect(stallToWaitOut([])).toBeUndefined();
    expect(stallToWaitOut([{ node_id: "1.1" }])).toBeUndefined();
    const untimed: Row[] = [
      { node_id: "1.1", stalled: limit(5) },
      { node_id: "1.2", stalled: { class: "workspace_busy" } },
    ];
    expect(stallToWaitOut(untimed)).toBeUndefined();
    const unstarted: Row[] = [
      { node_id: "1.1", stalled: limit(5) },
      { node_id: "1.2", not_started: true },
    ];
    expect(stallToWaitOut(unstarted)).toBeUndefined();
  });
});

describe("waitMs", () => {
  const until = (ms: number): RunFault => ({
    class: "provider_limit",
    retry_at: new Date(NOW.getTime() + ms).toISOString(),
  });

  it("is the time until the retry time, and 0 once it has passed", () => {
    expect(waitMs(until(90_000), NOW, HOUR_MS)).toBe(90_000);
    expect(waitMs(until(0), NOW, HOUR_MS)).toBe(0);
    expect(waitMs(until(-5000), NOW, HOUR_MS)).toBe(0);
    expect(waitMs(until(-5000), NOW, 0)).toBe(0);
  });

  it("is undefined without a retry time and beyond the cap", () => {
    expect(waitMs({ class: "provider_limit" }, NOW, HOUR_MS)).toBeUndefined();
    expect(waitMs(until(HOUR_MS), NOW, HOUR_MS)).toBe(HOUR_MS);
    expect(waitMs(until(HOUR_MS + 1), NOW, HOUR_MS)).toBeUndefined();
    expect(waitMs(until(1), NOW, 0)).toBeUndefined();
  });

  it("is undefined for a retry time that is no time", () => {
    const fault: RunFault = { class: "provider_limit", retry_at: "3pm" };
    expect(waitMs(fault, NOW, HOUR_MS)).toBeUndefined();
  });
});
