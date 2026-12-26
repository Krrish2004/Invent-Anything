import { describe, expect, it } from "vitest";
import { impactOf } from "./inventionImpact.js";
import type {
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";

const buildable = (
  depends_on: string[] = [],
  files?: string[],
): InventionDecision => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on,
  ...(files === undefined ? {} : { files }),
});
const split = (
  integration?: "none" | "tests",
  depends_on?: string[],
): InventionDecision => ({
  kind: "split",
  glue: "g",
  ...(integration === undefined ? {} : { integration }),
  ...(depends_on === undefined ? {} : { depends_on }),
});
const built = (path: string) => ({
  build_id: 1,
  passed: true,
  attempts: 1,
  files: [{ path, sha256: "a".repeat(64), loc: 10 }],
  test_files: [],
  loc: 10,
  test_command: ["npm", "test"],
  exit_code: 0,
  duration_ms: 3,
  upstream_build_ids: [],
});
const node = (
  node_id: string,
  decision: InventionDecision,
  path?: string,
): InventionNode => ({
  node_id,
  title: node_id,
  goal: "g",
  knowledge: null,
  decision,
  build: path === undefined ? null : built(path),
});
const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});

describe("impactOf", () => {
  const tree = ledgerOf(
    node("1", split("tests")),
    node("1.1", split("none")),
    node("1.1.1", buildable([], ["src/a.ts"]), "src/a.ts"),
    node("1.1.2", buildable(["1.1.1"]), "src/b.ts"),
    node("1.2", buildable(["1.1.2"]), "src/c.ts"),
  );

  it("lists owners, tested ancestors and dependents in post-order", () => {
    expect(impactOf(tree, ["src/a.ts"])).toEqual({
      changed: ["1.1.1"],
      rebuild: ["1"],
      rebuild_if_interface_changes: ["1.1.2", "1.2"],
    });
  });

  it("passes through integration none splits but lists those above", () => {
    expect(impactOf(tree, ["src/c.ts"]).rebuild).toEqual(["1"]);
  });

  it("lists a split with no integration field", () => {
    const ledger = ledgerOf(
      node("1", split()),
      node("1.1", buildable([], ["x.ts"])),
      node("1.2", buildable()),
    );
    expect(impactOf(ledger, ["x.ts"]).rebuild).toEqual(["1"]);
  });

  it("owns planned files when nothing is built and ignores unowned", () => {
    const ledger = ledgerOf(
      node("1", split("none")),
      node("1.1", buildable([], ["p.ts"])),
      node("1.2", buildable(["1.1"])),
    );
    expect(impactOf(ledger, ["p.ts", "zzz.ts"])).toEqual({
      changed: ["1.1"],
      rebuild: [],
      rebuild_if_interface_changes: ["1.2"],
    });
  });

  it("follows split depends_on transitively and excludes counted nodes", () => {
    const ledger = ledgerOf(
      node("1", split("tests")),
      node("1.1", buildable([], ["a.ts"])),
      node("1.2", split("none", ["1.1"])),
      node("1.2.1", buildable([])),
      node("1.2.2", buildable(["1.2"])),
    );
    expect(impactOf(ledger, ["a.ts"])).toEqual({
      changed: ["1.1"],
      rebuild: ["1"],
      rebuild_if_interface_changes: ["1.2.2", "1.2"],
    });
  });

  it("returns empty lists for no changes", () => {
    expect(impactOf(tree, [])).toEqual({
      changed: [],
      rebuild: [],
      rebuild_if_interface_changes: [],
    });
  });
});
