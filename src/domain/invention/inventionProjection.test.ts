import { describe, expect, it } from "vitest";
import type { InventionLedger } from "./inventionLedger.js";
import { applyInventionCommand } from "./inventionMethod.js";
import type { InventionCommand } from "./inventionMethod.js";
import {
  inventionDetail,
  inventionRow,
  inventionRows,
  projectInvention,
} from "./inventionProjection.js";
import { inventionResultSchema } from "./inventionResults.js";
import { inventionStatuses } from "./inventionStatus.js";
import { startInvention } from "./inventionUnderstanding.js";

const knowledge = {
  what_it_is: "x",
  what_it_does: "y",
  sources: [{ basis: "observed" as const, reference: "ref" }],
};
const file = (path: string, loc: number) => ({
  path,
  sha256: "a".repeat(64),
  loc,
});
const passed = (path: string, loc: number) => ({
  kind: "record_build" as const,
  outcome: {
    passed: true,
    files: [file(path, loc)],
    test_files: [],
    test_command: ["t"],
    exit_code: 0,
    duration_ms: 1,
  },
});

const apply = (ledger: InventionLedger, command: InventionCommand) => {
  const result = applyInventionCommand(ledger, command);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
};
const step = (ledger: InventionLedger, id: string, command: object) =>
  apply(ledger, {
    kind: "decide",
    node_id: id,
    ...command,
  } as InventionCommand);
const know = (ledger: InventionLedger, id: string) =>
  apply(ledger, { kind: "record_knowledge", node_id: id, knowledge });
const leaf = (decision: object) => ({ decision });
const buildable = {
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on: [],
};
const blocked = {
  kind: "blocked",
  constraint: "c",
  unblock_condition: null,
  invariant: true,
};
const contingent = {
  kind: "blocked",
  constraint: "c",
  unblock_condition: null,
};
const children = [
  { title: "Left", goal: "g" },
  { title: "Right", goal: "g" },
];

const splitTree = (leafDecision: object): InventionLedger => {
  let ledger = know(startInvention("Demo", "goal"), "1");
  ledger = step(ledger, "1", {
    decision: { kind: "split", glue: "join", children },
  });
  for (const id of ["1.1", "1.2"]) {
    ledger = step(know(ledger, id), id, leaf(leafDecision));
  }
  return ledger;
};
// Binary splits down the right spine: leaves are 1.1, 1.2.1, ... and the last spine node.
const sized = (estimates: number[], builtCount: number) => {
  let ledger = startInvention("Sized", "goal");
  const ids: string[] = [];
  let spine = "1";
  estimates.forEach((estimated_loc, i) => {
    const last = i === estimates.length - 1;
    ledger = know(ledger, spine);
    if (!last) {
      const split = {
        kind: "split",
        glue: "join",
        children: [
          { title: `L${i}`, goal: "g" },
          { title: `R${i}`, goal: "g" },
        ],
      };
      ledger = step(ledger, spine, { decision: split });
    }
    const id = last ? spine : `${spine}.1`;
    if (!last) ledger = know(ledger, id);
    ledger = step(ledger, id, {
      decision: { ...buildable, estimated_loc },
    });
    ids.push(id);
    spine = `${spine}.2`;
  });
  for (const id of ids.slice(0, builtCount)) {
    ledger = apply(ledger, { ...passed(`${id}.ts`, 30), node_id: id });
  }
  return { ledger, target: ids.at(-1) ?? "1" };
};
const parse = (value: unknown) => inventionResultSchema.safeParse(value);

describe("projectInvention", () => {
  it("projects a fresh ledger as decomposing with the root awaiting knowledge", () => {
    const projection = projectInvention(startInvention("Demo", "goal"));
    expect(parse(projection).success).toBe(true);
    expect(projection).toMatchObject({
      name: "Demo",
      revision: 1,
      phase: "decomposing",
      ready_to_build: [],
      next: { action: "record_knowledge", node_id: "1" },
    });
    expect(projection.progress.needs_knowledge).toBe(1);
  });

  it("projects a built three-node tree as complete with summed built_loc", () => {
    let ledger = splitTree(leaf(buildable).decision);
    const building = projectInvention(ledger);
    expect(building.phase).toBe("building");
    expect(building.ready_to_build).toEqual(["1.1", "1.2"]);
    expect(building.progress).toMatchObject({
      leaves: 2,
      max_depth: 1,
      estimated_loc: 20,
    });
    ledger = apply(ledger, { ...passed("a.ts", 7), node_id: "1.1" });
    ledger = apply(ledger, { ...passed("b.ts", 5), node_id: "1.2" });
    ledger = apply(ledger, { ...passed("c.ts", 3), node_id: "1" });
    const done = projectInvention(ledger);
    expect(parse(done).success).toBe(true);
    expect(done).toMatchObject({
      phase: "complete",
      ready_to_build: [],
      next: { action: "complete" },
    });
    expect(done.progress.built_loc).toBe(15);
  });

  it("projects a tree whose only open leaf is blocked as blocked", () => {
    const projection = projectInvention(splitTree(blocked));
    expect(parse(projection).success).toBe(true);
    expect(projection.phase).toBe("blocked");
    expect(projection.next.action).toBe("bounded");
  });

  it("keeps decomposing and asks to resolve a contingent constraint", () => {
    const projection = projectInvention(splitTree(contingent));
    expect(parse(projection).success).toBe(true);
    expect(projection.phase).toBe("decomposing");
    expect(projection.next.action).toBe("resolve_blocked");
  });

  it("caps ready_to_build at 32 ids in frontier order", () => {
    const grow = (
      ledger: InventionLedger,
      id: string,
      depth: number,
    ): InventionLedger => {
      const known = know(ledger, id);
      if (depth === 0) return step(known, id, { decision: buildable });
      const parts = [1, 2].map((n) => ({
        title: `Part ${id}.${n}`,
        goal: "g",
      }));
      const split = step(known, id, {
        decision: { kind: "split", glue: "join", children: parts },
      });
      return grow(grow(split, `${id}.1`, depth - 1), `${id}.2`, depth - 1);
    };
    const ledger = grow(startInvention("Wide", "goal"), "1", 6);
    const projection = projectInvention(ledger);
    expect(
      Object.values(ledger.nodes).filter(
        (n) => n.decision?.kind === "buildable",
      ),
    ).toHaveLength(64);
    expect(projection.ready_to_build).toHaveLength(32);
    expect(projection.ready_to_build[0]).toBe("1.1.1.1.1.1.1");
    expect(parse(projection).success).toBe(true);
  });

  it("adds extras verbatim and leaves no key for absent or undefined ones", () => {
    const ledger = startInvention("Demo", "goal");
    const bare = projectInvention(ledger);
    expect(Object.keys(bare).sort()).toEqual(
      [
        "name",
        "next",
        "phase",
        "progress",
        "ready_to_build",
        "revision",
        "verdict",
      ].sort(),
    );
    // The type forbids an undefined extra; untyped JavaScript callers can still pass one.
    const untypedExtras = { rows: undefined } as unknown as Parameters<
      typeof projectInvention
    >[1];
    expect("rows" in projectInvention(ledger, untypedExtras)).toBe(false);
    const rows = inventionRows(ledger, new Map([["1", "needs_knowledge"]]));
    const full = projectInvention(ledger, { rows, modified_nodes: ["1"] });
    expect(full.rows).toEqual(rows);
    expect(full.modified_nodes).toEqual(["1"]);
    expect("detail" in full).toBe(false);
    expect(parse(full).success).toBe(true);
  });

  it("carries a verdict whose kind follows the ledger", () => {
    let ledger = splitTree(leaf(buildable).decision);
    expect(projectInvention(startInvention("D", "g")).verdict?.kind).toBe(
      "open",
    );
    const now = projectInvention(ledger);
    expect(now.verdict).toMatchObject({
      kind: "buildable_now",
      remaining_estimated_loc: 20,
    });
    ledger = apply(ledger, { ...passed("a.ts", 7), node_id: "1.1" });
    ledger = apply(ledger, { ...passed("b.ts", 5), node_id: "1.2" });
    ledger = apply(ledger, { ...passed("c.ts", 3), node_id: "1" });
    const done = projectInvention(ledger);
    expect(done.verdict?.kind).toBe("complete");
    expect(parse(done).success).toBe(true);
  });

  it("re-exports the Rows functions", () => {
    expect(typeof inventionRow).toBe("function");
    expect(typeof inventionDetail).toBe("function");
  });
});

describe("projectInvention advice", () => {
  const nodeRow = (ledger: InventionLedger, id: string) =>
    inventionRow(ledger, inventionStatuses(ledger), id);

  it("appears for a buildable node predicted past the 120-line target", () => {
    const { ledger, target } = sized([10, 10, 10, 50], 3);
    const projection = projectInvention(ledger, {
      node: nodeRow(ledger, target),
    });
    expect(projection.advice).toHaveLength(1);
    expect(projection.advice?.[0]).toContain("predicts about 150 lines");
    expect(projection.advice?.[0]).toContain("120-line target");
    expect(parse(projection).success).toBe(true);
  });

  it("warns for a buildable node predicted past the 240-line spill limit", () => {
    const { ledger, target } = sized([10, 10, 10, 100], 3);
    const projection = projectInvention(ledger, {
      node: nodeRow(ledger, target),
    });
    expect(projection.advice?.[0]).toContain("240-line spill limit; split it");
  });

  it("is absent with fewer than 3 calibration samples", () => {
    const { ledger, target } = sized([10, 10, 40], 2);
    const projection = projectInvention(ledger, {
      node: nodeRow(ledger, target),
    });
    expect("advice" in projection).toBe(false);
  });

  it("is absent when the prediction is small, or no node is given", () => {
    const { ledger, target } = sized([10, 10, 10, 20], 3);
    const small = projectInvention(ledger, {
      node: nodeRow(ledger, target),
    });
    expect("advice" in small).toBe(false);
    const big = sized([10, 10, 10, 40], 3).ledger;
    expect("advice" in projectInvention(big)).toBe(false);
    expect(parse(small).success).toBe(true);
  });
});

describe("projectInvention with stale nodes", () => {
  const builtTree = () => {
    let ledger = splitTree(leaf(buildable).decision);
    ledger = apply(ledger, { ...passed("a.ts", 7), node_id: "1.1" });
    ledger = apply(ledger, { ...passed("b.ts", 5), node_id: "1.2" });
    return apply(ledger, { ...passed("c.ts", 3), node_id: "1" });
  };

  it("lists a stale node in ready_to_build and asks to rebuild it", () => {
    const projection = projectInvention(builtTree(), {
      stale: new Set(["1.1"]),
    });
    expect(parse(projection).success).toBe(true);
    expect(projection.phase).toBe("building");
    expect(projection.ready_to_build).toEqual(["1.1"]);
    expect(projection.next).toMatchObject({
      action: "rebuild",
      node_id: "1.1",
    });
    expect(projection.progress).toMatchObject({ stale: 1, waiting: 1 });
  });

  it("is unchanged when the stale set is omitted", () => {
    expect(projectInvention(builtTree()).phase).toBe("complete");
  });
});
