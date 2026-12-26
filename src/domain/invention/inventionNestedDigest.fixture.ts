import type {
  InventionBuild,
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";

// Small ledgers for the tests of inventionNestedDigest.ts: plain nodes with recorded builds.

type Buildable = Extract<InventionDecision, { kind: "buildable" }>;

const sources = [{ basis: "observed" as const, reference: "r" }];
const knowledge = { what_it_is: "a", what_it_does: "b", sources };
export const hex = (c: string) => c.repeat(64);
export const unit: Buildable = {
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 5,
  depends_on: [],
};
export const joined: InventionDecision = {
  kind: "split",
  glue: "g",
  integration: "none",
};
export const fact: InventionDecision = {
  kind: "atomic_fact",
  statement: "s",
  sources,
};
export const zod = {
  kind: "package",
  ecosystem: "npm",
  name: "zod",
  version: "4",
} as const;
const filesOf = (digests: Record<string, string>) =>
  Object.entries(digests).map(([path, sha256]) => ({ path, sha256, loc: 5 }));
export const built = (
  id: number,
  files: Record<string, string>,
  tests: Record<string, string> = {},
): InventionBuild => ({
  build_id: id,
  passed: true,
  attempts: 1,
  files: filesOf(files),
  test_files: filesOf(tests),
  loc: 5,
  test_command: ["x"],
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids: [],
});
export const aBuild = (test = hex("1")): InventionBuild =>
  built(2, { "src/a.c": hex("a") }, { "tests/a.c": test });
export const bBuild = (b = hex("b")): InventionBuild =>
  built(3, { "src/b.c": b });
export const pinBuild = (id: number, digest: string): InventionBuild => ({
  ...built(id, {}),
  interface_digest: digest,
  pin: { digest, detail: "lock entry" },
});
export const node = (
  id: string,
  decision: InventionDecision | null,
  build: InventionBuild | null = null,
): InventionNode => ({
  node_id: id,
  title: `T${id}`,
  goal: "g",
  knowledge,
  decision,
  build,
});
export const pinned = (
  id: string,
  buildId: number,
  digest: string,
): InventionNode =>
  node(id, { ...unit, existing: { source: zod } }, pinBuild(buildId, digest));
export const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 9,
  nodes: Object.fromEntries(nodes.map((n) => [n.node_id, n])),
});
export const two = (
  left: InventionBuild | null,
  right: InventionBuild | null,
): InventionLedger =>
  ledgerOf(
    node("1", joined),
    node("1.1", unit, left),
    node("1.2", unit, right),
  );
// 1 joins 1.1 (src/a.c and its test) and 1.2 (src/b.c).
export const pair = (b = hex("b"), test = hex("1")): InventionLedger =>
  two(aBuild(test), bBuild(b));
// The same files under other node ids, as after a regroup: 1.1 holds b; 1.2 joins a fact and a.
export const regrouped = (): InventionLedger =>
  ledgerOf(
    node("1", joined),
    node("1.1", unit, bBuild()),
    node("1.2", joined),
    node("1.2.1", fact),
    node("1.2.2", unit, aBuild()),
  );
// The pair with a build on the root too: a glue file and a test over both parts, built on 2 and 3.
export const glued = (integration: "none" | "tests"): InventionLedger => {
  const own: InventionBuild = {
    ...built(4, { "src/glue.c": hex("9") }, { "tests/glue.c": hex("8") }),
    upstream_build_ids: [2, 3],
  };
  return ledgerOf(
    node("1", { kind: "split", glue: "g", integration }, own),
    node("1.1", unit, aBuild()),
    node("1.2", unit, bBuild()),
  );
};
