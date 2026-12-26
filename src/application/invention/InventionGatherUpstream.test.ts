import { describe, expect, it } from "vitest";

import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { upstreamOf } from "./InventionGatherUpstream.js";

const built = (id: string, title: string, paths: string[]): InventionNode =>
  ({
    node_id: id,
    title,
    goal: "g",
    decision: null,
    build: {
      passed: true,
      files: paths.map((path) => ({ path })),
      test_files: [],
      loc: 0,
    },
  }) as unknown as InventionNode;

const ledgerOf = (nodes: Record<string, InventionNode>): InventionLedger =>
  ({ name: "p", revision: 1, nodes }) as unknown as InventionLedger;

describe("upstreamOf", () => {
  const ledger = ledgerOf({
    "1.1": built("1.1", "Parser", ["src/parser.ts"]),
    "1.2": built("1.2", "Lexer", ["src/lexer.ts", "src/tokens.ts"]),
  });

  it("yields the row of an import owned by a known node", () => {
    expect(upstreamOf(ledger, "1.3", ["src/parser.ts"])).toEqual([
      { node_id: "1.1", title: "Parser", path: "src/parser.ts" },
    ]);
  });

  it("yields nothing for an import owned by no node", () => {
    expect(upstreamOf(ledger, "1.3", ["src/unknown.ts"])).toEqual([]);
    expect(upstreamOf(ledger, "1.3", [])).toEqual([]);
  });

  it("yields nothing when the owner id is not a ledger key", () => {
    const keyed = ledgerOf({ "1.9": built("1.1", "Parser", ["src/p.ts"]) });
    expect(upstreamOf(keyed, "1.3", ["src/p.ts"])).toEqual([]);
  });

  it("skips the node itself and keeps one entry per node", () => {
    expect(upstreamOf(ledger, "1.1", ["src/parser.ts"])).toEqual([]);
    expect(
      upstreamOf(ledger, "1.3", ["src/lexer.ts", "src/tokens.ts"]),
    ).toEqual([{ node_id: "1.2", title: "Lexer", path: "src/lexer.ts" }]);
  });
});
