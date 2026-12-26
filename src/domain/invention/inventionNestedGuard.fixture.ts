import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { checkNestedDecision } from "./inventionNestedGuard.js";
import type { NestedDecision } from "./inventionNestedGuard.js";

// Small trees and helpers for the tests of inventionNestedGuard.ts.

// Only the fields the guard reads: the other fields of a buildable decision play no part in it.
export const unit = { kind: "buildable", depends_on: [] };
const sha = "c".repeat(64);
const zod = { kind: "package", ecosystem: "npm", name: "zod", version: "4" };
export const existing = { source: zod };
export const mounts = { workspace: "/other", node_id: "1", digest: sha };
export const reuses = { catalog: "/srv/ia/catalog.jsonl", entry_id: sha };

// Nodes are plain objects cast to the node type, so the tests type-check whether or not the
// source union already has the `invention` member.
export const node = (
  id: string,
  decision: object | null,
  built: string[] = [],
): InventionNode =>
  ({
    node_id: id,
    title: `T${id}`,
    decision,
    build:
      built.length === 0
        ? null
        : { files: built.map((path) => ({ path, sha256: sha, loc: 1 })) },
  }) as unknown as InventionNode;
const split = (id: string): InventionNode =>
  node(id, { kind: "split", glue: "g" });
export const open = (id: string): InventionNode => node(id, null);
export const nested = (path: string): NestedDecision => ({
  ...unit,
  existing: { source: { kind: "invention", path } },
});
export const nestedNode = (id: string, path: string): InventionNode =>
  node(id, nested(path));
const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((n) => [n.node_id, n])),
});

// 1.2.1 plans kernel/kmain.c with its test, and built kernel/kmain.c and lib/string.c.
const kernelPlan = ["kernel/kmain.c", "tests/kmain.test.c"];
const kernelBuilt = ["kernel/kmain.c", "lib/string.c"];
const kernel = node("1.2.1", { ...unit, files: kernelPlan }, kernelBuilt);
// 1.1 and 1.2.1 are given; 1.2.2 is the node most cases decide.
export const tree = (first: InventionNode, second = kernel): InventionLedger =>
  ledgerOf(split("1"), first, split("1.2"), second, open("1.2.2"));
// An OS: 1.1 is the memory manager, a nested invention in mm/.
export const os = (): InventionLedger => tree(nestedNode("1.1", "mm"));
// The same tree with no nested leaf: 1.1 is not decided yet.
export const plain = (): InventionLedger => tree(open("1.1"));
// Two leaves: 1.1 is a nested invention in `path`, 1.2 is the node being decided.
export const beside = (path: string): InventionLedger =>
  ledgerOf(split("1"), nestedNode("1.1", path), open("1.2"));

export const check = (
  ledger: InventionLedger,
  id: string,
  asked: NestedDecision,
) => {
  const target = ledger.nodes[id];
  if (target === undefined) throw new Error(`no node ${id}`);
  return checkNestedDecision(ledger, target, asked);
};
/** What the guard says: `ok`, or the refusal as `<rule> <node id>: <message>`. */
export const said = (...args: Parameters<typeof check>): string => {
  const result = check(...args);
  if (result.ok) return "ok";
  const { rule, node_id, message } = result.error;
  return `${rule} ${node_id}: ${message}`;
};
