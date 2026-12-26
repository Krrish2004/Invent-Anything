import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  catalogEntries,
  inventionCatalogEntrySchema,
  searchCatalog,
} from "./inventionCatalog.js";
import type { InventionCatalogEntry } from "./inventionCatalog.js";
import { inventionBuildSchema } from "./inventionLedger.js";
import type {
  InventionBuild,
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { inventionStatuses } from "./inventionStatus.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const knowledge = {
  what_it_is: "x",
  what_it_does: "y",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const built = (id: string, title: string, passed = true): InventionNode => ({
  node_id: id,
  title,
  goal: `goal of ${title}`,
  knowledge,
  decision: {
    kind: "buildable",
    interface: `export const ${title.toLowerCase()} = 1`,
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
  },
  build: {
    build_id: 1,
    passed,
    attempts: 1,
    files: [{ path: `src/${id}.ts`, sha256: sha(id), loc: 3 }],
    test_files: [],
    loc: 3,
    test_command: ["npm", "test"],
    exit_code: 0,
    duration_ms: 1,
    upstream_build_ids: [],
  },
});
const ledger: InventionLedger = {
  format: "rea.invention-ledger",
  version: 1,
  name: "Demo",
  revision: 1,
  nodes: {
    "1": {
      node_id: "1",
      title: "Root",
      goal: "root",
      knowledge,
      decision: { kind: "split", glue: "g" },
      build: null,
    },
    "1.2": built("1.2", "Beta"),
    "1.1": built("1.1", "Alpha"),
    "1.1.1": built("1.1.1", "Failed", false),
  },
};
const AT = "2026-01-01T00:00:00.000Z";

type Buildable = Extract<InventionDecision, { kind: "buildable" }>;
const rebuilt = (
  node: InventionNode,
  over: Partial<InventionBuild>,
): InventionNode => ({
  ...node,
  build: { ...(node.build as InventionBuild), ...over },
});
const redecided = (
  node: InventionNode,
  over: Partial<Buildable>,
): InventionNode =>
  node.decision?.kind === "buildable"
    ? { ...node, decision: { ...node.decision, ...over } }
    : node;
const words = (count: number) => Array.from({ length: count }, () => "w");
const ZOD = {
  kind: "package",
  ecosystem: "npm",
  name: "zod",
  version: "4.0.0",
} as const;

describe("catalogEntries", () => {
  it("lists complete buildable leaves in pre-order with a content id", () => {
    const entries = catalogEntries(ledger, "/ws", AT);
    expect(entries.map((e) => e.node_id)).toEqual(["1.1", "1.2"]);
    const [first] = entries;
    expect(first).toMatchObject({
      invention: "Demo",
      title: "Alpha",
      goal: "goal of Alpha",
      interface: "export const alpha = 1",
      test_command: ["npm", "test"],
      workspace: "/ws",
      published_at: AT,
      files: [{ path: "src/1.1.ts", sha256: sha("1.1"), loc: 3 }],
    });
    expect(first?.entry_id).toBe(sha(`/ws\n1.1\n${sha("1.1")}`));
    expect(inventionCatalogEntrySchema.safeParse(first).success).toBe(true);
  });

  it("changes the id with the workspace or file content", () => {
    const a = catalogEntries(ledger, "/a", AT)[0]?.entry_id;
    const b = catalogEntries(ledger, "/b", AT)[0]?.entry_id;
    expect(a).not.toBe(b);
  });
});

describe("catalogEntries leaves out what is not finished", () => {
  type Nodes = Record<string, InventionNode>;
  const root = ledger.nodes["1"] as InventionNode;
  const alpha = built("1.1", "Alpha");
  const treeOf = (nodes: Nodes): InventionLedger => ({
    ...ledger,
    nodes: { "1": root, ...nodes },
  });
  const entriesOf = (nodes: Nodes) => catalogEntries(treeOf(nodes), "/ws", AT);
  const idsOf = (nodes: Nodes): string[] =>
    entriesOf(nodes).map((entry) => entry.node_id);
  const statusOf = (nodes: Nodes, id: string) =>
    inventionStatuses(treeOf(nodes)).get(id);
  // Beta depends on Alpha and recorded the build of Alpha it was tested with.
  const dependent = redecided(built("1.2", "Beta"), { depends_on: ["1.1"] });
  const beta = rebuilt(dependent, { upstream_build_ids: [1] });

  it("leaves out a passing leaf that still needs knowledge", () => {
    const blank = { ...alpha, knowledge: null };
    const nodes = { "1.1": blank, "1.2": built("1.2", "Beta") };
    expect(statusOf(nodes, "1.1")).toBe("needs_knowledge");
    expect(idsOf(nodes)).toEqual(["1.2"]);
  });

  it("leaves out a passing leaf whose dependency was rebuilt since", () => {
    expect(idsOf({ "1.1": alpha, "1.2": beta })).toEqual(["1.1", "1.2"]);
    const nodes = { "1.1": rebuilt(alpha, { build_id: 2 }), "1.2": beta };
    expect(statusOf(nodes, "1.2")).toBe("ready_to_build");
    expect(idsOf(nodes)).toEqual(["1.1"]);
  });

  it("leaves out a passing leaf that waits for a failed dependency", () => {
    const nodes = { "1.1": built("1.1", "Alpha", false), "1.2": beta };
    expect(statusOf(nodes, "1.2")).toBe("waiting");
    expect(idsOf(nodes)).toEqual([]);
  });

  it("leaves out a complete existing-software leaf, which has no files", () => {
    const decided = redecided(built("1.2", "Zod"), {
      existing: { source: ZOD },
    });
    const pinned = rebuilt(decided, {
      files: [],
      loc: 0,
      pin: { digest: sha("zod"), detail: "zod 4.0.0 in package-lock.json" },
    });
    const nodes = { "1.1": alpha, "1.2": pinned };
    expect(statusOf(nodes, "1.2")).toBe("complete");
    expect(idsOf(nodes)).toEqual(["1.1"]);
  });

  it("publishes a build with the longest test command a build may record", () => {
    const long = rebuilt(alpha, { test_command: words(2048) });
    expect(inventionBuildSchema.safeParse(long.build).success).toBe(true);
    const [entry] = entriesOf({ "1.1": long });
    expect(entry?.test_command).toHaveLength(2048);
    expect(inventionCatalogEntrySchema.safeParse(entry).success).toBe(true);
  });
});

describe("searchCatalog", () => {
  const entry = (
    id: string,
    over: Partial<InventionCatalogEntry>,
  ): InventionCatalogEntry => ({
    ...(catalogEntries(ledger, "/ws", AT)[0] as InventionCatalogEntry),
    entry_id: id.padEnd(64, "0"),
    title: "none",
    goal: "none",
    interface: "none",
    ...over,
  });

  it("weights title 3, interface 2 and goal 1 and drops zero scores", () => {
    const entries = [
      entry("a", { goal: "rate limiter" }),
      entry("b", { title: "Rate limiter" }),
      entry("c", { interface: "rate limiter" }),
      entry("d", {}),
    ];
    const found = searchCatalog(entries, "Rate-limiter x", 10);
    expect(found.map((e) => e.entry_id[0])).toEqual(["b", "c", "a"]);
  });

  it("breaks ties by latest publication then id, dedupes and limits", () => {
    const old = entry("a", {
      title: "lock",
      published_at: "2025-01-01T00:00:00.000Z",
    });
    const fresh = { ...old, published_at: AT };
    const other = entry("b", { title: "lock", published_at: AT });
    const found = searchCatalog([old, fresh, other], "lock", 10);
    expect(found.map((e) => e.entry_id[0])).toEqual(["a", "b"]);
    expect(found[0]?.published_at).toBe(AT);
    expect(searchCatalog([old, other], "lock", 1)).toHaveLength(1);
    expect(searchCatalog([old], "a", 5)).toEqual([]);
  });
});

describe("inventionCatalogEntrySchema limits", () => {
  const base = catalogEntries(ledger, "/ws", AT)[0] as InventionCatalogEntry;
  const accepts = (over: Record<string, unknown>) =>
    inventionCatalogEntrySchema.safeParse({ ...base, ...over }).success;

  it("takes a 64-character lowercase hex entry id, zero digits included, and no other length", () => {
    expect(accepts({ entry_id: "0123456789abcdef".repeat(4) })).toBe(true);
    expect(accepts({ entry_id: "0".repeat(64) })).toBe(true);
    expect(accepts({ entry_id: "a".repeat(63) })).toBe(false);
    expect(accepts({ entry_id: "a".repeat(65) })).toBe(false);
  });

  it("caps the interface at exactly 4000 characters", () => {
    expect(accepts({ interface: "x".repeat(4000) })).toBe(true);
    expect(accepts({ interface: "x".repeat(4001) })).toBe(false);
  });

  it("takes a test command of 1 to 2048 words, as a build may record", () => {
    expect(accepts({ test_command: words(2048) })).toBe(true);
    expect(accepts({ test_command: words(2049) })).toBe(false);
    expect(accepts({ test_command: [] })).toBe(false);
    expect(accepts({ test_command: ["npm", ""] })).toBe(false);
  });

  it("still takes what older versions wrote: 64 command words and no files", () => {
    expect(accepts({ test_command: words(64), files: [] })).toBe(true);
  });
});

describe("searchCatalog token length", () => {
  it("matches two-character tokens", () => {
    const base = catalogEntries(ledger, "/ws", AT)[0] as InventionCatalogEntry;
    const entry = { ...base, title: "io", goal: "none", interface: "none" };
    expect(searchCatalog([entry], "io", 5)).toHaveLength(1);
  });
});
