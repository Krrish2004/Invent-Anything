import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionRunRow } from "../../domain/invention/inventionRunJournal.js";
import { err, ok } from "../../domain/result.js";
import type { BudgetContext } from "./InventionBudget.js";
import { rowsOf, subtreeOf, type BudgetWalk } from "./InventionBudgetTree.js";

const WS = "/work/space";
const NOW = new Date("2026-11-27T10:00:00.000Z");
const MM = join(WS, "mm");
const FS = join(MM, "fs");
const DEEP = join(FS, "deep");
const FOURTH = join(DEEP, "fourth");

const row = (usd: number): InventionRunRow => ({
  at: NOW.toISOString(),
  operation: "invent",
  kind: "builder",
  node_id: "1",
  attempts: 0,
  ok: true,
  usd,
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

const ledgerOf = (nodes: Readonly<Record<string, unknown>>): InventionLedger =>
  ({
    format: "rea.invention-ledger",
    version: 1,
    name: "thing",
    revision: 1,
    nodes,
  }) as unknown as InventionLedger;

/** The open root every test ledger holds, so the walk starts at node 1. */
const root = { node_id: "1", decision: null };

interface World {
  readonly journals?: Readonly<Record<string, readonly InventionRunRow[]>>;
  readonly ledgers?: Readonly<Record<string, InventionLedger | null>>;
  /** Share paths whose folder does not exist yet: the resolver answers null. */
  readonly missing?: readonly string[];
  readonly journalFails?: readonly string[];
  readonly ledgerFails?: readonly string[];
  readonly nestedFails?: readonly string[];
  readonly noNested?: boolean;
  readonly noLinked?: boolean;
  readonly noRunRows?: boolean;
}

/** One walk over fake ports; every folder resolves to `join(workspace, path)`. */
const walkOver = (world: World = {}) => {
  const reads: string[] = [];
  const refusal = () =>
    err(new AnalysisInputError("test", { userMessage: "read refused" }));
  const store: Record<string, unknown> = {};
  if (!world.noRunRows)
    store.readRunRows = async (folder: string) => {
      reads.push(folder);
      return world.journalFails?.includes(folder) === true
        ? refusal()
        : ok({ rows: world.journals?.[folder] ?? [] });
    };
  const probe: Record<string, unknown> = {};
  if (!world.noNested)
    probe.nestedWorkspace = async (workspace: string, path: string) => {
      if (world.missing?.includes(path) === true) return ok(null);
      return world.nestedFails?.includes(path) === true
        ? refusal()
        : ok(join(workspace, path));
    };
  if (!world.noLinked)
    probe.readLinkedLedger = async (folder: string) =>
      world.ledgerFails?.includes(folder) === true
        ? refusal()
        : ok(world.ledgers?.[folder] ?? null);
  const context = { store, probe, queue: {} } as unknown as BudgetContext;
  const walk: BudgetWalk = {
    context,
    operation: "invent",
    at: NOW,
    counted: new Map(),
    unread: new Set(),
  };
  return { walk, reads };
};

/** One nested leaf of the root ledger, at `path`, written by `written`. */
const step = (written: string, path = written, level = 1) => ({
  parent: WS,
  leaf: { node_id: "1.1", path },
  written,
  level,
});

describe("rowsOf", () => {
  it("reads the rows of one folder", async () => {
    const { walk } = walkOver({ journals: { [MM]: [row(2)] } });
    expect(await rowsOf(walk, MM, "mm")).toEqual([row(2)]);
    expect([...walk.unread]).toEqual([]);
  });

  it("is undefined and unread without the journal port or on a failed read", async () => {
    const bare = walkOver({ noRunRows: true });
    expect(await rowsOf(bare.walk, MM, "mm")).toBeUndefined();
    expect([...bare.walk.unread]).toEqual(["mm"]);
    const broken = walkOver({ journalFails: [MM] });
    expect(await rowsOf(broken.walk, MM, "mm")).toBeUndefined();
    expect([...broken.walk.unread]).toEqual(["mm"]);
  });
});

describe("subtreeOf", () => {
  it("sums the journal of the folder and of the nested leaves below it", async () => {
    const { walk } = walkOver({
      journals: { [MM]: [row(2)], [FS]: [row(4)] },
      ledgers: {
        [MM]: ledgerOf({ "1": root, "1.1": nestedNode("1.1", "fs") }),
      },
    });
    const sub = await subtreeOf(walk, step("mm"));
    expect(sub).toEqual({ spend: { usd: 6, day_usd: 6 }, counted: true });
    expect([...walk.unread]).toEqual([]);
  });

  it("is undefined and unread when the folder cannot be resolved or made", async () => {
    const bare = walkOver({ noNested: true, journals: { [MM]: [row(2)] } });
    expect(await subtreeOf(bare.walk, step("mm"))).toBeUndefined();
    expect([...bare.walk.unread]).toEqual(["mm"]);
    expect(bare.reads).toEqual([]);
    const refused = walkOver({
      nestedFails: ["mm"],
      journals: { [MM]: [row(2)] },
    });
    expect(await subtreeOf(refused.walk, step("mm"))).toBeUndefined();
    expect([...refused.walk.unread]).toEqual(["mm"]);
  });

  it("is undefined and not unread for a folder that does not exist yet", async () => {
    const { walk, reads } = walkOver({
      missing: ["mm"],
      journals: { [MM]: [row(2)] },
    });
    expect(await subtreeOf(walk, step("mm"))).toBeUndefined();
    expect([...walk.unread]).toEqual([]);
    expect(reads).toEqual([]);
  });

  it("is undefined and not unread for a leaf whose path cannot hold a nested invention", async () => {
    const { walk, reads } = walkOver({ journals: { [WS]: [row(2)] } });
    expect(await subtreeOf(walk, step(".", "."))).toBeUndefined();
    expect([...walk.unread]).toEqual([]);
    expect(reads).toEqual([]);
  });

  it("answers a folder already counted from the count and reads it once", async () => {
    const { walk, reads } = walkOver({
      journals: { [MM]: [row(2)] },
      ledgers: { [MM]: ledgerOf({ "1": root }) },
    });
    const first = await subtreeOf(walk, step("mm"));
    const second = await subtreeOf(walk, step("mm"));
    expect(first).toEqual({ spend: { usd: 2, day_usd: 2 }, counted: true });
    expect(second).toEqual({ spend: { usd: 2, day_usd: 2 }, counted: false });
    expect(reads.filter((folder) => folder === MM)).toHaveLength(1);
  });

  it("counts the journal and reports unread when the ledger port is off or fails", async () => {
    const bare = walkOver({ noLinked: true, journals: { [MM]: [row(2)] } });
    expect(await subtreeOf(bare.walk, step("mm"))).toEqual({
      spend: { usd: 2, day_usd: 2 },
      counted: true,
    });
    expect([...bare.walk.unread]).toEqual(["mm"]);
    const broken = walkOver({
      ledgerFails: [MM],
      journals: { [MM]: [row(2)] },
    });
    expect(await subtreeOf(broken.walk, step("mm"))).toEqual({
      spend: { usd: 2, day_usd: 2 },
      counted: true,
    });
    expect([...broken.walk.unread]).toEqual(["mm"]);
  });

  it("is not unread for a folder that holds no ledger", async () => {
    const { walk } = walkOver({ journals: { [MM]: [row(2)] } });
    expect(await subtreeOf(walk, step("mm"))).toEqual({
      spend: { usd: 2, day_usd: 2 },
      counted: true,
    });
    expect([...walk.unread]).toEqual([]);
  });

  it("walks down to NESTED_MAX_DEPTH levels and counts no journal below", async () => {
    const { walk, reads } = walkOver({
      journals: {
        [MM]: [row(1)],
        [FS]: [row(1)],
        [DEEP]: [row(1)],
        [FOURTH]: [row(100)],
      },
      ledgers: {
        [MM]: ledgerOf({ "1": root, "1.1": nestedNode("1.1", "fs") }),
        [FS]: ledgerOf({ "1": root, "1.1": nestedNode("1.1", "deep") }),
        [DEEP]: ledgerOf({ "1": root, "1.1": nestedNode("1.1", "fourth") }),
      },
    });
    const sub = await subtreeOf(walk, step("mm"));
    // mm is level 1, fs level 2 and deep level 3: all counted; fourth is level 4: not.
    expect(sub?.spend).toEqual({ usd: 3, day_usd: 3 });
    expect(reads).toContain(DEEP);
    expect(reads).not.toContain(FOURTH);
    expect([...walk.unread]).toEqual([]);
  });
});
