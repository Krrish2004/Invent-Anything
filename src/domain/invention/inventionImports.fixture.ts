import type {
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import {
  built,
  hex,
  joined,
  ledgerOf,
  node,
  pair,
  unit,
} from "./inventionNestedDigest.fixture.js";

// Parent trees with nested leaves, and the ledgers of their providers, for the tests of
// inventionImports.ts.

// A nested leaf and an import leaf are plain objects cast to the decision type, so the tests
// type-check whether or not the source union already has the `invention` and `import` members.
export const existing = (
  id: string,
  source: object,
  dependsOn: string[] = [],
): InventionNode => {
  const decision = { ...unit, depends_on: dependsOn, existing: { source } };
  return node(id, decision as unknown as InventionDecision);
};
export const nested = (
  id: string,
  path: string,
  dependsOn: string[] = [],
): InventionNode => existing(id, { kind: "invention", path }, dependsOn);

// An OS: 1.1.1 is the shared types, 1.1.2 the memory manager, which imports the types, and 1.2
// the file system, which imports the memory manager.
export const os = (): InventionLedger =>
  ledgerOf(
    node("1", joined),
    node("1.1", joined),
    nested("1.1.1", "lib/types"),
    nested("1.1.2", "./mm/", ["1.1.1"]),
    nested("1.2", "fs", ["1.1.2"]),
  );
// The ledger of the types: one complete leaf that built src/types.h.
export const typesLedger = (): InventionLedger =>
  ledgerOf(node("1", unit, built(2, { "src/types.h": hex("1") })));
// The ledgers of the two providers of the OS, by folder: the memory manager built src/a.c and src/b.c.
export const children = (): Map<string, InventionLedger> =>
  new Map([
    ["lib/types", typesLedger()],
    ["mm", pair()],
  ]);

// A consumer at the end of a chain of splits, which depends on `count` nested leaves p0, p1, ...
export const fan = (
  count: number,
  folder = (index: number): string => `p${index}`,
) => {
  const nodes: InventionNode[] = [];
  const ids: string[] = [];
  let id = "1";
  for (let index = 0; index < count; index += 1) {
    nodes.push(node(id, joined), nested(`${id}.1`, folder(index)));
    ids.push(`${id}.1`);
    id = `${id}.2`;
  }
  nodes.push(nested(id, "top", ids));
  return { ledger: ledgerOf(...nodes), consumer: id, ids };
};
