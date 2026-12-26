import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { InventionExistingSource } from "./inventionExistingSource.js";
import type {
  InventionBuild,
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import {
  mountMatches,
  mountOf,
  subtreeBuildFiles,
  subtreeDigest,
  subtreePins,
} from "./inventionMount.js";
import { inventionStatuses } from "./inventionStatus.js";

const knowledge = {
  what_it_is: "a",
  what_it_does: "b",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const hex = (c: string) => c.repeat(64);
const buildable: InventionDecision = {
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 5,
  depends_on: [],
};
const passing = (path: string, digest: string): InventionBuild => ({
  build_id: 1,
  passed: true,
  attempts: 1,
  files: [{ path, sha256: digest, loc: 5 }],
  test_files: [],
  loc: 5,
  test_command: ["x"],
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids: [],
});
const node = (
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
const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((n) => [n.node_id, n])),
});
const tree = (second = hex("b")) =>
  ledgerOf(
    node("1", { kind: "split", glue: "g", integration: "none" }),
    node("1.1", buildable, passing("a.ts", hex("a"))),
    node("1.2", buildable, passing("b.ts", second)),
  );

describe("subtreeBuildFiles", () => {
  it("lists every build file of the subtree in pre-order", () => {
    expect(subtreeBuildFiles(tree(), "1")).toEqual([
      { node_id: "1.1", path: "a.ts", sha256: hex("a") },
      { node_id: "1.2", path: "b.ts", sha256: hex("b") },
    ]);
    expect(subtreeBuildFiles(tree(), "1.2")).toHaveLength(1);
    expect(subtreeBuildFiles(tree(), "1.9")).toEqual([]);
  });
});

describe("subtreeDigest", () => {
  it("is a stable sha256 that changes with any file digest", () => {
    const digest = subtreeDigest(tree(), "1");
    expect(digest).toMatch(/^[0-9a-f]{64}$/u);
    expect(subtreeDigest(tree(), "1")).toBe(digest);
    expect(subtreeDigest(tree(hex("c")), "1")).not.toBe(digest);
  });

  it("is null for an unknown node or an incomplete subtree", () => {
    expect(subtreeDigest(tree(), "1.9")).toBeNull();
    const open = ledgerOf(
      node("1", { kind: "split", glue: "g", integration: "none" }),
      node("1.1", buildable, passing("a.ts", hex("a"))),
      node("1.2", buildable),
    );
    expect(subtreeDigest(open, "1")).toBeNull();
    expect(subtreeDigest(open, "1.1")).not.toBeNull();
  });
});

describe("mountMatches", () => {
  const ledger = tree();
  const statuses = inventionStatuses(ledger);
  const digest = subtreeDigest(ledger, "1") as string;
  const mount = { workspace: "/w", node_id: "1", digest };

  it("accepts a complete subtree with the same digest", () => {
    expect(mountMatches(ledger, statuses, mount).ok).toBe(true);
  });

  it.each([
    ["unknown node", { ...mount, node_id: "1.9" }],
    ["drifted digest", { ...mount, digest: hex("0") }],
  ])("refuses mount_drift for %s", (_name, bad) => {
    const result = mountMatches(ledger, statuses, bad);
    if (result.ok) throw new Error("expected refusal");
    expect(result.error.rule).toBe("mount_drift");
    expect(result.error.node_id).toBe(bad.node_id);
  });

  it("refuses when the node is not complete", () => {
    const open = ledgerOf(node("1", buildable));
    const result = mountMatches(open, inventionStatuses(open), mount);
    if (result.ok) throw new Error("expected refusal");
    expect(result.error.rule).toBe("mount_drift");
  });
});

const split: InventionDecision = {
  kind: "split",
  glue: "g",
  integration: "none",
};
type Leaf = Extract<InventionDecision, { kind: "buildable" }>;
const leafWith = (extra: Pick<Leaf, "existing" | "mounts">): Leaf => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 5,
  depends_on: [],
  ...extra,
});
const kernel: InventionExistingSource = {
  kind: "file",
  path: "boot/kernel.img",
  sha256: hex("f"),
};
const libc: InventionExistingSource = {
  kind: "package",
  ecosystem: "apt",
  name: "libc6-dev",
  version: "2.39",
};
const using = (source: InventionExistingSource): InventionDecision =>
  leafWith({ existing: { source } });
const pinned = (digest: string): InventionBuild => ({
  ...passing("unused", digest),
  files: [],
  loc: 0,
  pin: { digest, detail: "pinned" },
});

describe("mountOf", () => {
  const mount = { workspace: "/w", node_id: "1.2", digest: hex("d") };

  it("gives the mount a buildable decision records", () => {
    expect(mountOf(node("1", leafWith({ mounts: mount })))).toEqual(mount);
  });

  it("is undefined without a node, a decision or a mount", () => {
    expect(mountOf(undefined)).toBeUndefined();
    expect(mountOf(node("1", null))).toBeUndefined();
    expect(mountOf(node("1", split))).toBeUndefined();
    expect(mountOf(node("1", buildable))).toBeUndefined();
    expect(mountOf(node("1", using(kernel)))).toBeUndefined();
  });
});

describe("subtreePins", () => {
  const ledger = ledgerOf(
    node("1", split),
    node("1.1", using(kernel), pinned(hex("d"))),
    node("1.2", split),
    node("1.2.1", buildable, passing("a.ts", hex("a"))),
    node("1.2.2", using(libc), pinned(hex("e"))),
  );

  it("lists the pinned existing leaves of the subtree in pre-order", () => {
    expect(subtreePins(ledger, "1")).toEqual([
      { node_id: "1.1", source: kernel, digest: hex("d") },
      { node_id: "1.2.2", source: libc, digest: hex("e") },
    ]);
    expect(subtreePins(ledger, "1.2")).toEqual([
      { node_id: "1.2.2", source: libc, digest: hex("e") },
    ]);
    expect(subtreePins(ledger, "1.2.1")).toEqual([]);
    expect(subtreePins(ledger, "1.9")).toEqual([]);
  });

  it("leaves out an existing leaf with no pin and a pin with no existing software", () => {
    const open = ledgerOf(
      node("1", split),
      node("1.1", using(kernel)),
      node("1.2", buildable, pinned(hex("e"))),
    );
    expect(subtreePins(open, "1")).toEqual([]);
  });

  it("leaves the subtree digest as it was: build files only, no pins", () => {
    const lines = [`1.2.1:${hex("a")}`].join("\n");
    expect(subtreeDigest(ledger, "1")).toBe(
      createHash("sha256").update(lines).digest("hex"),
    );
    const two = [`1.1:${hex("a")}`, `1.2:${hex("b")}`].join("\n");
    expect(subtreeDigest(tree(), "1")).toBe(
      createHash("sha256").update(two).digest("hex"),
    );
  });
});
