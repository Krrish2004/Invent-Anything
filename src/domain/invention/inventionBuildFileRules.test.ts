import { describe, expect, it } from "vitest";
import {
  checkBuildFiles,
  isSpilled,
  sumBuildLoc,
} from "./inventionBuildFileRules.js";
import type {
  InventionBuildFile,
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";

const knowledge = {
  what_it_is: "a thing",
  what_it_does: "does it",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const buildable = (depends_on: string[] = []): InventionDecision => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on,
});
const node = (
  node_id: string,
  decision: InventionDecision | null,
  extra: Partial<InventionNode> = {},
): InventionNode => ({
  node_id,
  title: node_id,
  goal: "g",
  knowledge: decision === null ? null : knowledge,
  decision,
  build: null,
  ...extra,
});
const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 5,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});
const file = (path: string, loc = 10): InventionBuildFile => ({
  path,
  sha256: "a".repeat(64),
  loc,
});
const split = (): InventionDecision => ({ kind: "split", glue: "g" });
const twoLeaves = (second: InventionDecision = buildable()): InventionLedger =>
  ledgerOf(node("1", split()), node("1.1", buildable()), node("1.2", second));
const rule = (result: { ok: boolean; error?: { rule: string } }) =>
  result.ok ? null : result.error?.rule;
const withPassingBuild = (
  ledger: InventionLedger,
  id: string,
): InventionLedger => {
  const target = ledger.nodes[id];
  if (target === undefined) throw new Error(`missing ${id}`);
  const build_id = ledger.revision + 1;
  return {
    ...ledger,
    revision: build_id,
    nodes: {
      ...ledger.nodes,
      [id]: {
        ...target,
        build: {
          build_id,
          passed: true,
          attempts: 1,
          files: [file("a.ts")],
          test_files: [file("a.test.ts")],
          loc: 10,
          test_command: ["npm", "test"],
          exit_code: 0,
          duration_ms: 3,
          upstream_build_ids: [],
        },
      },
    },
  };
};

describe("checkBuildFiles", () => {
  it("requires files for a buildable node only", () => {
    const ledger = twoLeaves();
    expect(rule(checkBuildFiles(ledger, "1.1", []))).toBe("files_required");
    expect(checkBuildFiles(ledger, "1", []).ok).toBe(true);
  });
  it("accepts 121..240 lines as a spill and refuses 241", () => {
    const check = (loc: number) =>
      checkBuildFiles(twoLeaves(), "1.1", [file("a.ts", loc)]);
    expect(check(120).ok).toBe(true);
    expect(check(121).ok).toBe(true);
    expect(check(200).ok).toBe(true);
    expect(check(240).ok).toBe(true);
    const refused = checkBuildFiles(twoLeaves(), "1.1", [
      file("a.ts", 200),
      file("b.ts", 41),
    ]);
    expect(rule(refused)).toBe("loc_limit");
    expect(!refused.ok && refused.error.message).toBe(
      "Files hold 241 lines, over the spill limit of 240 (target 120); split the node.",
    );
  });
  it("refuses a path another node built, but not its test files", () => {
    const built = withPassingBuild(twoLeaves(), "1.1");
    expect(rule(checkBuildFiles(built, "1.2", [file("a.ts")]))).toBe(
      "file_owned_elsewhere",
    );
    expect(checkBuildFiles(built, "1.2", [file("a.test.ts")]).ok).toBe(true);
    expect(checkBuildFiles(built, "1.1", [file("a.ts")]).ok).toBe(true);
  });
});

describe("isSpilled", () => {
  it("is true only above the 120-line target", () => {
    expect([isSpilled(0), isSpilled(120), isSpilled(121)]).toEqual([
      false,
      false,
      true,
    ]);
  });
});

describe("sumBuildLoc", () => {
  it("adds the line counts of the files", () => {
    expect(sumBuildLoc([file("a.ts", 7), file("b.ts", 5)])).toBe(12);
    expect(sumBuildLoc([])).toBe(0);
  });
});
