import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionBudget } from "../../domain/invention/inventionBudget.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionRunRow } from "../../domain/invention/inventionRunJournal.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok, type Result } from "../../domain/result.js";
import {
  budgetStops,
  projectBudget,
  whenBudgetAllows,
  type BudgetContext,
  type ProjectBudget,
} from "./InventionBudget.js";

const WS = "/work/space";
const NOW = new Date("2026-11-27T10:00:00.000Z");
const now = () => NOW;
const RESULT = projectInvention(startInvention("Thing", "goal"));
const MM = join(WS, "mm");
const GPU = join(WS, "gpu");
const FS = join(MM, "fs");
const CEILING =
  "The project budget is used up: $5.00 spent of the $5.00 ceiling_usd in .ia/budget.json.";
const DAY =
  "The day cap is used up: $5.00 spent in the last 24 hours of the $5.00 per_day_usd in .ia/budget.json.";
const REMEDY =
  "Raise the limit in .ia/budget.json, or wait until the 24 hour window has moved on, then repeat the same call.";

const row = (usd: number): InventionRunRow => ({
  at: NOW.toISOString(),
  operation: "invent",
  kind: "builder",
  node_id: "1",
  attempts: 0,
  ok: true,
  usd,
});

/** A row stamped now, for the entry functions that take no clock of their own. */
const recentRow = (usd: number): InventionRunRow => ({
  ...row(usd),
  at: new Date().toISOString(),
});

/** One node whose buildable decision is an existing nested invention at `path`. */
const nestedNode = (node_id: string, path: string) => ({
  node_id,
  title: `node ${node_id}`,
  goal: "goal",
  knowledge: null,
  decision: {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
    existing: { source: { kind: "invention", path } },
  },
  build: null,
});

const openNode = (node_id: string) => ({
  node_id,
  title: `node ${node_id}`,
  goal: "goal",
  knowledge: null,
  decision: null,
  build: null,
});

const ledgerOf = (nodes: Readonly<Record<string, unknown>>): InventionLedger =>
  ({
    format: "rea.invention-ledger",
    version: 1,
    name: "thing",
    revision: 1,
    nodes,
  }) as unknown as InventionLedger;

type Broken = "budget" | "journal" | "ledger" | "nested";

interface World {
  /** The answer of the budget file; null and absent are both a missing file. */
  readonly budget?: InventionBudget | null;
  /** Run journals by folder, the workspace itself included. */
  readonly journals?: Readonly<Record<string, readonly InventionRunRow[]>>;
  /** Ledgers by folder, the workspace's ledger included. */
  readonly ledgers?: Readonly<Record<string, InventionLedger | null>>;
  /** Share paths whose folder does not exist yet: the resolver answers null. */
  readonly missing?: readonly string[];
  /** Folders, or share paths, whose read refuses. */
  readonly refuse?: Readonly<Partial<Record<Broken, readonly string[]>>>;
  /** Ports left off the store and the probe altogether. */
  readonly off?: readonly string[];
}

/** The fake store and probe: every folder resolves to `join(workspace, path)`. */
const setup = (world: World = {}) => {
  const reads: string[] = [];
  const refusal = () =>
    err(new AnalysisInputError("test", { userMessage: "read refused" }));
  const off = (port: string) => world.off?.includes(port) === true;
  const broken = (port: Broken, name: string) =>
    world.refuse?.[port]?.includes(name) === true;
  const store: Record<string, unknown> = {
    read: async (workspace: string) =>
      broken("ledger", workspace)
        ? refusal()
        : ok(world.ledgers?.[workspace] ?? null),
  };
  if (!off("readBudget"))
    store.readBudget = async () =>
      broken("budget", WS) ? refusal() : ok(world.budget ?? null);
  if (!off("readRunRows"))
    store.readRunRows = async (workspace: string) => {
      reads.push(workspace);
      return broken("journal", workspace)
        ? refusal()
        : ok({ rows: world.journals?.[workspace] ?? [] });
    };
  const probe: Record<string, unknown> = {};
  if (!off("nestedWorkspace"))
    probe.nestedWorkspace = async (workspace: string, path: string) => {
      if (world.missing?.includes(path) === true) return ok(null);
      return broken("nested", path) ? refusal() : ok(join(workspace, path));
    };
  if (!off("readLinkedLedger"))
    probe.readLinkedLedger = async (folder: string) =>
      broken("ledger", folder)
        ? refusal()
        : ok(world.ledgers?.[folder] ?? null);
  const context = { store, probe, queue: {} } as unknown as BudgetContext;
  return { context, reads };
};

const ran = async () => ok(RESULT);

/** Unwrap a project budget, failing the test on a refusal or on no budget. */
const budgetOf = (
  result: Result<ProjectBudget | null, AnalysisError>,
): ProjectBudget => {
  if (!result.ok) throw result.error;
  if (result.value === null) throw new Error("expected a project budget");
  return result.value;
};

describe("projectBudget", () => {
  it("is null for a store with no budget port and for a missing file", async () => {
    const { context } = setup({ off: ["readBudget"] });
    expect(await projectBudget(context, WS, "invent", now)).toEqual({
      ok: true,
      value: null,
    });
    const { context: open } = setup({});
    expect(await projectBudget(open, WS, "invent", now)).toEqual({
      ok: true,
      value: null,
    });
  });

  it("passes on the refusal of a budget file that cannot be read", async () => {
    const { context } = setup({ refuse: { budget: [WS] } });
    const result = await projectBudget(context, WS, "invent", now);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error.userMessage).toBe("read refused");
  });

  it("adds the root, two nested folders and a nested child, once each", async () => {
    const { context } = setup({
      budget: { ceiling_usd: 40 },
      journals: {
        [WS]: [row(1)],
        [MM]: [row(2)],
        [GPU]: [row(3)],
        [FS]: [row(4)],
      },
      ledgers: {
        [WS]: ledgerOf({
          "1": openNode("1"),
          "1.1": nestedNode("1.1", "mm"),
          "1.2": nestedNode("1.2", "gpu"),
        }),
        [MM]: ledgerOf({
          "1": openNode("1"),
          "1.1": nestedNode("1.1", "fs"),
        }),
      },
    });
    const budget = budgetOf(await projectBudget(context, WS, "invent", now));
    expect(budget.spend).toEqual({ usd: 10, day_usd: 10 });
    expect(budget.folders.get("mm")).toEqual({ usd: 6, day_usd: 6 });
    expect(budget.folders.get("gpu")).toEqual({ usd: 3, day_usd: 3 });
    expect([...budget.folders.keys()]).toEqual(["mm", "gpu"]);
    expect(budget.unread).toEqual([]);
    expect(budget.verdict).toEqual({ reached: false, left_usd: 30 });
  });

  it("counts one real folder reached by two leaves once", async () => {
    const { context, reads } = setup({
      budget: { ceiling_usd: 40 },
      journals: { [WS]: [row(1)], [MM]: [row(2)] },
      ledgers: {
        [WS]: ledgerOf({
          "1": openNode("1"),
          "1.1": nestedNode("1.1", "mm"),
          "1.2": nestedNode("1.2", "mm"),
        }),
      },
    });
    const budget = budgetOf(await projectBudget(context, WS, "invent", now));
    expect(budget.spend).toEqual({ usd: 3, day_usd: 3 });
    expect(reads.filter((folder) => folder === MM)).toHaveLength(1);
  });

  it("counts nothing and reports unread for a folder whose journal cannot be read", async () => {
    const { context } = setup({
      budget: { ceiling_usd: 40 },
      journals: { [WS]: [row(1)], [MM]: [row(2)] },
      ledgers: {
        [WS]: ledgerOf({
          "1": openNode("1"),
          "1.1": nestedNode("1.1", "mm"),
        }),
      },
      refuse: { journal: [MM] },
    });
    const budget = budgetOf(await projectBudget(context, WS, "invent", now));
    expect(budget.spend).toEqual({ usd: 1, day_usd: 1 });
    expect(budget.unread).toEqual(["mm"]);
    expect(budget.folders.get("mm")).toEqual({ usd: 0, day_usd: 0 });
  });

  it("leaves a folder that does not exist yet out of unread and out of the spend", async () => {
    const { context, reads } = setup({
      budget: { ceiling_usd: 40 },
      journals: { [WS]: [row(1)], [MM]: [row(2)] },
      ledgers: {
        [WS]: ledgerOf({
          "1": openNode("1"),
          "1.1": nestedNode("1.1", "mm"),
        }),
      },
      missing: ["mm"],
    });
    const budget = budgetOf(await projectBudget(context, WS, "invent", now));
    expect(budget.spend).toEqual({ usd: 1, day_usd: 1 });
    expect(budget.unread).toEqual([]);
    expect(budget.folders.size).toBe(0);
    expect(reads).toEqual([WS]);
  });

  it("adds the workspace to unread when its ledger cannot be read", async () => {
    const { context } = setup({
      budget: { ceiling_usd: 40 },
      journals: { [WS]: [row(1)], [MM]: [row(2)] },
      ledgers: {
        [WS]: ledgerOf({
          "1": openNode("1"),
          "1.1": nestedNode("1.1", "mm"),
        }),
      },
      refuse: { ledger: [WS] },
    });
    const budget = budgetOf(await projectBudget(context, WS, "invent", now));
    expect(budget.spend).toEqual({ usd: 1, day_usd: 1 });
    expect(budget.unread).toEqual(["."]);
    expect(budget.folders.size).toBe(0);
  });

  it("counts nothing and reports every folder unread without the journal port", async () => {
    const { context } = setup({
      budget: { ceiling_usd: 40 },
      ledgers: {
        [WS]: ledgerOf({
          "1": openNode("1"),
          "1.1": nestedNode("1.1", "mm"),
        }),
      },
      off: ["readRunRows"],
    });
    const budget = budgetOf(await projectBudget(context, WS, "invent", now));
    expect(budget.spend).toEqual({ usd: 0, day_usd: 0 });
    expect(budget.unread).toEqual([".", "mm"]);
    expect(budget.folders.get("mm")).toEqual({ usd: 0, day_usd: 0 });
  });
});

describe("whenBudgetAllows", () => {
  const call = { workspace: WS, operation: "dispatch_invention", starts: true };

  it("runs a preview and a workspace with no budget without reading a journal", async () => {
    const { context, reads } = setup({ budget: null });
    const preview = await whenBudgetAllows(
      context,
      { ...call, starts: false },
      ran,
    );
    expect(preview).toEqual({ ok: true, value: RESULT });
    expect(reads).toEqual([]);
    const open = await whenBudgetAllows(context, call, ran);
    expect(open).toEqual({ ok: true, value: RESULT });
    expect(reads).toEqual([]);
  });

  it("refuses an applied call at a reached ceiling and lets a preview through", async () => {
    const { context } = setup({
      budget: { ceiling_usd: 5 },
      journals: { [WS]: [recentRow(5)] },
    });
    const refused = await whenBudgetAllows(context, call, ran);
    expect(refused.ok).toBe(false);
    if (refused.ok) throw new Error("expected a refusal");
    expect(refused.error).toBeInstanceOf(AnalysisInputError);
    const input = refused.error as AnalysisInputError;
    expect(input.userMessage).toBe(CEILING);
    expect(input.remediationAction).toBe(REMEDY);
    expect(input.conformsToInputContract).toBe(true);
    const preview = await whenBudgetAllows(
      context,
      { ...call, starts: false },
      ran,
    );
    expect(preview.ok).toBe(true);
  });

  it("refuses at a reached day cap under the ceiling", async () => {
    const { context } = setup({
      budget: { ceiling_usd: 40, per_day_usd: 5 },
      journals: { [WS]: [recentRow(5)] },
    });
    const refused = await whenBudgetAllows(context, call, ran);
    expect(refused.ok).toBe(false);
    if (refused.ok) throw new Error("expected a refusal");
    expect(refused.error.userMessage).toBe(DAY);
  });

  it("adds one limitation line for the folders that could not be read", async () => {
    const { context } = setup({
      budget: { ceiling_usd: 40 },
      journals: { [WS]: [recentRow(1)], [MM]: [recentRow(2)] },
      ledgers: {
        [WS]: ledgerOf({
          "1": openNode("1"),
          "1.1": nestedNode("1.1", "mm"),
        }),
      },
      refuse: { journal: [MM] },
    });
    const result = await whenBudgetAllows(context, call, ran);
    if (!result.ok) throw result.error;
    expect(result.value.limitations).toEqual([
      "The project budget could not count mm: their run journals or ledgers could not be read.",
    ]);
  });

  it("passes a failed run through unchanged when a folder is unread", async () => {
    const { context } = setup({
      budget: { ceiling_usd: 40 },
      journals: { [WS]: [recentRow(1)], [MM]: [recentRow(2)] },
      ledgers: {
        [WS]: ledgerOf({
          "1": openNode("1"),
          "1.1": nestedNode("1.1", "mm"),
        }),
      },
      refuse: { journal: [MM] },
    });
    const failure = err(
      new AnalysisInputError("test", { userMessage: "run refused" }),
    );
    const result = await whenBudgetAllows(context, call, async () => failure);
    expect(result).toBe(failure);
  });
});

describe("budgetStops", () => {
  it("is false for a workspace with no budget and leaves the tally alone", async () => {
    const { context } = setup({});
    const tally: { notStarted?: string[] } = {};
    expect(await budgetStops(context, WS, tally)).toBe(false);
    expect(tally.notStarted).toBeUndefined();
  });

  it("is false for a workspace with an unread folder and room under the ceiling", async () => {
    const { context } = setup({
      budget: { ceiling_usd: 40 },
      journals: { [WS]: [recentRow(1)], [MM]: [recentRow(2)] },
      ledgers: {
        [WS]: ledgerOf({
          "1": openNode("1"),
          "1.1": nestedNode("1.1", "mm"),
        }),
      },
      refuse: { journal: [MM] },
    });
    const tally: { notStarted?: string[] } = {};
    expect(await budgetStops(context, WS, tally)).toBe(false);
    expect(tally.notStarted).toBeUndefined();
  });

  it("is true with the reason when the budget is reached", async () => {
    const { context } = setup({
      budget: { ceiling_usd: 5 },
      journals: { [WS]: [recentRow(5)] },
    });
    const tally: { notStarted?: string[] } = {};
    expect(await budgetStops(context, WS, tally)).toBe(true);
    expect(tally.notStarted).toEqual([
      `${CEILING} IA stopped before starting more work.`,
    ]);
  });

  it("is true with the message when the budget file cannot be read", async () => {
    const { context } = setup({ refuse: { budget: [WS] } });
    const tally: { notStarted?: string[] } = {};
    expect(await budgetStops(context, WS, tally)).toBe(true);
    expect(tally.notStarted).toEqual([
      "read refused IA stopped before starting more work.",
    ]);
  });
});
