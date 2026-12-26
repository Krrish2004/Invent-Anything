import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionCostHistory } from "../../domain/invention/inventionCostHistory.js";
import type { InventionRunRow } from "../../domain/invention/inventionRunJournal.js";
import { err, ok } from "../../domain/result.js";
import {
  journalEntries,
  recordRound,
  spendsNothing,
  type RunJournalContext,
} from "./InventionRunJournal.js";

const WS = "/work/space";
const AT = "2026-11-27T10:00:00.000Z";
const now = () => new Date(AT);
const scope = { workspace: WS, operation: "dispatch_invention" };
const START = { planned: 0, dispatched: 0 };
const ONE_EACH = { planned: 1, dispatched: 1 };
const SPEND = { usd: 0, runs: 1, input_tokens: 4, output_tokens: 1 };

const planned = (node_id: string, usd?: number) => ({
  node_id,
  attempts: 1,
  decided: "split" as const,
  ...(usd !== undefined && { spend: { ...SPEND, usd } }),
});
const built = (node_id: string, passed: boolean, usd?: number) => ({
  node_id,
  attempts: 1,
  passed,
  ...(!passed && { reason: `${node_id} broke` }),
  ...(usd !== undefined && { spend: { ...SPEND, usd } }),
});
const refusal = (userMessage: string) =>
  err(new AnalysisInputError("test", { userMessage }));

type Port = "append" | "costs";

/** The ports the fake store leaves out (`journal`, `costs` set to false) and those that refuse (`fail`). */
interface Options {
  readonly journal?: boolean;
  readonly costs?: boolean;
  readonly fail?: readonly Port[];
}

/** A store that keeps the journal batches and the written histories in memory. */
const setup = (options: Options = {}) => {
  const batches: InventionRunRow[][] = [];
  const written: InventionCostHistory[] = [];
  const fails = (port: Port) => options.fail?.includes(port) === true;
  const store = {
    ...(options.journal !== false && {
      appendRunRows: async (_ws: string, rows: readonly InventionRunRow[]) => {
        if (fails("append")) return refusal("Cannot append: EACCES");
        batches.push([...rows]);
        return ok(null);
      },
    }),
    ...(options.costs !== false && {
      writeCostHistory: async (_ws: string, next: InventionCostHistory) => {
        if (fails("costs")) return refusal("Cannot write: ENOSPC");
        written.push(next);
        return ok(null);
      },
    }),
  };
  const context = { store } as unknown as RunJournalContext;
  return { context, batches, written };
};

describe("spendsNothing", () => {
  it("is true for no entries and for entries without a spend", () => {
    expect(spendsNothing({})).toBe(true);
    expect(spendsNothing({ planned: [planned("1")] })).toBe(true);
    expect(spendsNothing({ dispatched: [built("1.1", true)] })).toBe(true);
  });

  it("is false once one planner or builder entry spent", () => {
    expect(spendsNothing({ planned: [planned("1", 0.25)] })).toBe(false);
    const mixed = [built("1.1", true), built("1.2", true, 0)];
    expect(spendsNothing({ dispatched: mixed })).toBe(false);
  });
});

describe("journalEntries", () => {
  it("appends one row per entry, stamped with the operation and the time", async () => {
    const { context, batches } = setup();
    const entries = {
      planned: [planned("1", 0.25)],
      dispatched: [built("1.1", true), built("1.2", false)],
    };
    expect(await journalEntries(context, scope, entries, now)).toBeUndefined();
    expect(batches).toHaveLength(1);
    expect(batches[0]?.map((row) => [row.kind, row.node_id, row.ok])).toEqual([
      ["planner", "1", true],
      ["builder", "1.1", true],
      ["builder", "1.2", false],
    ]);
    for (const row of batches[0] ?? [])
      expect(row).toMatchObject({ at: AT, operation: "dispatch_invention" });
    expect(batches[0]?.[2]?.reason).toBe("1.2 broke");
  });

  it("stamps the current time when no clock is given", async () => {
    const { context, batches } = setup();
    await journalEntries(context, scope, { planned: [planned("1")] });
    const at = Date.parse(batches[0]?.[0]?.at ?? "");
    expect(Math.abs(Date.now() - at)).toBeLessThan(60_000);
  });

  it("appends nothing for no entries", async () => {
    const { context, batches } = setup();
    expect(await journalEntries(context, scope, {}, now)).toBeUndefined();
    expect(batches).toEqual([]);
  });

  it("does nothing for a store that keeps no journal", async () => {
    const { context } = setup({ journal: false });
    const entries = { dispatched: [built("1.1", true)] };
    expect(await journalEntries(context, scope, entries, now)).toBeUndefined();
  });

  it("returns why the journal could not be written", async () => {
    const { context, batches } = setup({ fail: ["append"] });
    const entries = { dispatched: [built("1.1", true)] };
    expect(await journalEntries(context, scope, entries, now)).toBe(
      "The run journal could not be written (Cannot append: EACCES). The project budget may undercount spend in /work/space.",
    );
    expect(batches).toEqual([]);
  });
});

describe("recordRound", () => {
  const history: InventionCostHistory = {
    planner: { usd: 1, runs: 2 },
    builder: { usd: 2, runs: 4 },
    builder_by_model: { haiku: { usd: 0.5, runs: 10, passed: 9 } },
  };
  const haiku = {
    ...built("1.1", true, 0.5),
    models: ["haiku"],
    spend_by_model: { haiku: { ...SPEND, usd: 0.5 } },
  };

  it("advances the checkpoint without journaling settled entries again", async () => {
    const { context, batches } = setup();
    const tally = {
      planned: [planned("1"), planned("1.2")],
      dispatched: [built("1.1", true), built("1.2.1", false)],
    };
    const mark = await recordRound(context, WS, tally, ONE_EACH);
    expect(mark).toEqual({ planned: 2, dispatched: 2 });
    expect(batches).toEqual([]);
  });

  it("checkpoints the dollars and runs per kind and leaves the per-model records as read", async () => {
    const { context, written } = setup();
    const tally = {
      planned: [planned("1", 0.25)],
      dispatched: [haiku],
      history,
    };
    await recordRound(context, WS, tally, START);
    expect(written).toEqual([
      {
        planner: { usd: 1.25, runs: 3 },
        builder: { usd: 2.5, runs: 5 },
        builder_by_model: { haiku: { usd: 0.5, runs: 10, passed: 9 } },
      },
    ]);
  });

  it("checkpoints the whole run so far, not only the last round, on an empty history", async () => {
    const { context, written } = setup();
    const tally = {
      planned: [planned("1", 0.25)],
      dispatched: [built("1.1", true, 0.5), built("1.2", true, 0.5)],
    };
    await recordRound(context, WS, tally, ONE_EACH);
    expect(written).toEqual([
      { planner: { usd: 0.25, runs: 1 }, builder: { usd: 1, runs: 2 } },
    ]);
  });

  it("does nothing when the round added no entry", async () => {
    const { context, batches, written } = setup();
    const tally = { planned: [planned("1", 0.25)], dispatched: [], history };
    const since = { planned: 1, dispatched: 0 };
    expect(await recordRound(context, WS, tally, since)).toEqual(since);
    expect(batches).toEqual([]);
    expect(written).toEqual([]);
  });

  it("writes no checkpoint when nothing was spent", async () => {
    const { context, batches, written } = setup();
    const tally = { planned: [planned("1")], dispatched: [], history };
    await recordRound(context, WS, tally, START);
    expect(batches).toEqual([]);
    expect(written).toEqual([]);
  });

  it("returns the mark when the cost history cannot be written", async () => {
    const { context } = setup({ fail: ["append", "costs"] });
    const tally = { planned: [planned("1", 0.25)], dispatched: [haiku] };
    expect(await recordRound(context, WS, tally, START)).toEqual(ONE_EACH);
  });

  it("works with a store that keeps neither a journal nor a history", async () => {
    const { context } = setup({ journal: false, costs: false });
    const tally = { planned: [planned("1", 0.25)], dispatched: [haiku] };
    expect(await recordRound(context, WS, tally, START)).toEqual(ONE_EACH);
  });
});
