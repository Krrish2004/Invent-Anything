import { describe, expect, it } from "vitest";

import {
  defectId,
  type DefectRow,
} from "../../domain/invention/inventionDefects.js";
import { ok } from "../../domain/result.js";
import type { DefectContext } from "./InventionDefects.js";
import { defectNodes, settleRepaired } from "./InventionRepairDefects.js";

const WS = "/work/space";
const AT = "2026-12-01T10:00:00.000Z";

const row = (path: string, patch: Partial<DefectRow> = {}): DefectRow => ({
  at: AT,
  id: defectId("diff", path),
  state: "open",
  finder: "diff",
  case: path,
  kind: "output",
  node_id: "1",
  ...patch,
});

const idOf = (path: string): string => defectId("diff", path);

/** A store that keeps the defect list in memory; `list: false` leaves the defect ports out. */
const setup = (rows: readonly DefectRow[], list = true) => {
  const kept = [...rows];
  const batches: DefectRow[][] = [];
  const store = {
    ...(list && {
      appendDefects: async (_ws: string, added: readonly DefectRow[]) => {
        batches.push([...added]);
        kept.push(...added);
        return ok(null);
      },
      readDefects: async () => ok({ rows: [...kept] }),
    }),
  };
  const context = { store } as unknown as DefectContext;
  return { context, batches };
};

describe("defectNodes", () => {
  it("gives one node per open group that names one, with the owner as the one suspect", async () => {
    const { context } = setup([
      row("a.c", { owner: "1.1" }),
      row("b.c", { owner: "1.1" }),
      row("c.c", { node_id: "2" }),
    ]);
    expect(await defectNodes(context, WS)).toEqual([
      {
        node_id: "1",
        suspects: ["1.1"],
        ids: [idOf("a.c"), idOf("b.c")],
      },
      { node_id: "2", suspects: [], ids: [idOf("c.c")] },
    ]);
  });

  it("skips groups that name no node and defects that are not open", async () => {
    const nameless: DefectRow = {
      at: AT,
      id: idOf("a.c"),
      state: "open",
      finder: "diff",
      case: "a.c",
      kind: "output",
    };
    const { context } = setup([
      nameless,
      row("b.c", { state: "closed" }),
      row("c.c", { state: "repaired" }),
    ]);
    expect(await defectNodes(context, WS)).toEqual([]);
  });

  it("merges the groups of one node, keeping each owner once", async () => {
    const { context } = setup([
      row("a.c", { stage: "parse", owner: "1.1" }),
      row("b.c", { stage: "lower", owner: "1.2" }),
      row("c.c", { stage: "lower", owner: "1.2" }),
    ]);
    // The larger group (lower, two cases) comes first, so its owner stands first.
    expect(await defectNodes(context, WS)).toEqual([
      {
        node_id: "1",
        suspects: ["1.2", "1.1"],
        ids: [idOf("b.c"), idOf("c.c"), idOf("a.c")],
      },
    ]);
  });

  it("is empty for a store that keeps no defect list", async () => {
    const { context } = setup([row("a.c")], false);
    expect(await defectNodes(context, WS)).toEqual([]);
  });
});

describe("settleRepaired", () => {
  it("marks the open cases repaired through the node", async () => {
    const { context, batches } = setup([
      row("a.c"),
      row("b.c", { state: "closed" }),
    ]);
    await settleRepaired(context, WS, {
      node_id: "1",
      ids: [idOf("a.c"), idOf("b.c"), idOf("z.c")],
    });
    expect(batches).toHaveLength(1);
    expect(batches[0]?.[0]).toMatchObject({
      id: idOf("a.c"),
      state: "repaired",
      note: "repaired through node 1",
    });
  });

  it("appends nothing for ids that name no open defect", async () => {
    const { context, batches } = setup([row("b.c", { state: "closed" })]);
    await settleRepaired(context, WS, {
      node_id: "1",
      ids: [idOf("b.c"), idOf("z.c")],
    });
    expect(batches).toEqual([]);
  });

  it("does not fail for a store that keeps no defect list", async () => {
    const { context } = setup([], false);
    await settleRepaired(context, WS, { node_id: "1", ids: [idOf("a.c")] });
  });
});
