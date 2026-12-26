import { describe, expect, it } from "vitest";
import { admitBuild, recordBuild } from "./inventionBuild.js";
import type { InventionBuildOutcome } from "./inventionBuild.js";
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
const outcome = (
  passed: boolean,
  files: InventionBuildFile[] = [file("a.ts")],
): InventionBuildOutcome => ({
  passed,
  files,
  test_files: [file("a.test.ts")],
  test_command: ["npm", "test"],
  exit_code: passed ? 0 : 1,
  duration_ms: 3,
});
const digest = (char: string): string => char.repeat(64);
const split = (): InventionDecision => ({ kind: "split", glue: "g" });
const twoLeaves = (second: InventionDecision = buildable()): InventionLedger =>
  ledgerOf(node("1", split()), node("1.1", buildable()), node("1.2", second));
const rule = (result: { ok: boolean; error?: { rule: string } }) =>
  result.ok ? null : result.error?.rule;
const mustOk = <T>(
  result: { ok: true; value: T } | { ok: false; error: unknown },
): T => {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
};

describe("recordBuild through a none split", () => {
  it("records the derived stamp and refuses to build the none split", () => {
    const none: InventionDecision = {
      kind: "split",
      glue: "g",
      integration: "none",
    };
    const base = ledgerOf(
      node("1", { kind: "split", glue: "g" }),
      node("1.1", buildable()),
      node("1.2", none),
      node("1.2.1", buildable()),
      node("1.2.2", buildable()),
    );
    const a = mustOk(recordBuild(base, "1.2.1", outcome(true, [file("a.ts")])));
    const b = mustOk(recordBuild(a, "1.2.2", outcome(true, [file("b.ts")])));
    const c = mustOk(recordBuild(b, "1.1", outcome(true, [file("c.ts")])));
    expect(rule(recordBuild(c, "1.2", outcome(true, [])))).toBe(
      "not_buildable",
    );
    const root = mustOk(recordBuild(c, "1", outcome(true, [])));
    expect(root.nodes["1"]?.build?.upstream_build_ids).toEqual([
      c.nodes["1.1"]?.build?.build_id,
      b.nodes["1.2.2"]?.build?.build_id,
    ]);
  });
});

describe("recordBuild", () => {
  it("completes a passing leaf with the next revision as build_id", () => {
    const ledger = twoLeaves();
    const next = mustOk(recordBuild(ledger, "1.1", outcome(true)));
    const build = next.nodes["1.1"]?.build;
    expect(next.revision).toBe(6);
    expect(build).toMatchObject({ build_id: 6, attempts: 1, loc: 10 });
    expect(ledger.nodes["1.1"]?.build).toBeNull();
  });
  it("records a failure, leaving the node ready with attempts 2 on retry", () => {
    const first = mustOk(recordBuild(twoLeaves(), "1.1", outcome(false)));
    const second = mustOk(recordBuild(first, "1.1", outcome(false)));
    expect(second.nodes["1.1"]?.build).toMatchObject({
      passed: false,
      attempts: 2,
    });
    expect(admitBuild(second, "1.1").ok).toBe(true);
  });
  it("propagates refusals", () => {
    expect(rule(recordBuild(twoLeaves(), "1.1", outcome(true, [])))).toBe(
      "files_required",
    );
  });
  it("admits the parent after both leaves pass and records child build ids", () => {
    const first = mustOk(recordBuild(twoLeaves(), "1.1", outcome(true)));
    const second = mustOk(
      recordBuild(first, "1.2", outcome(true, [file("b.ts")])),
    );
    expect(admitBuild(second, "1").ok).toBe(true);
    const root = mustOk(recordBuild(second, "1", outcome(true, [])));
    expect(root.nodes["1"]?.build?.upstream_build_ids).toEqual([6, 7]);
  });
  it("records dependency interface stamps in upstream_build_ids", () => {
    const ledger = ledgerOf(
      node("1", split()),
      node("1.1", buildable()),
      node("1.2", buildable(["1.1"])),
    );
    const first = mustOk(
      recordBuild(ledger, "1.1", {
        ...outcome(true),
        interface_digest: digest("a"),
      }),
    );
    const dependent = mustOk(
      recordBuild(first, "1.2", outcome(true, [file("b.ts")])),
    );
    expect(dependent.nodes["1.2"]?.build?.upstream_build_ids).toEqual([6]);
  });
  it("records the digest, mutation and a fresh interface_id on first build", () => {
    const next = mustOk(
      recordBuild(twoLeaves(), "1.1", {
        ...outcome(true),
        interface_digest: digest("a"),
        mutation: { mutants: 4, killed: 3 },
      }),
    );
    expect(next.nodes["1.1"]?.build).toMatchObject({
      build_id: 6,
      interface_id: 6,
      interface_digest: digest("a"),
      mutation: { mutants: 4, killed: 3 },
    });
  });
  it("keeps the interface_id for the same digest and renews it for a new one", () => {
    const withDigest = (text: string) => ({
      ...outcome(true),
      interface_digest: digest(text),
    });
    const first = mustOk(recordBuild(twoLeaves(), "1.1", withDigest("a")));
    const same = mustOk(recordBuild(first, "1.1", withDigest("a")));
    expect(same.nodes["1.1"]?.build).toMatchObject({
      build_id: 7,
      interface_id: 6,
    });
    const changed = mustOk(recordBuild(same, "1.1", withDigest("b")));
    expect(changed.nodes["1.1"]?.build).toMatchObject({
      build_id: 8,
      interface_id: 8,
    });
  });
  it("falls back to an old build's build_id when it had no interface_id", () => {
    const old = twoLeaves();
    const legacy: InventionLedger = {
      ...old,
      nodes: {
        ...old.nodes,
        "1.1": {
          ...node("1.1", buildable()),
          build: {
            build_id: 3,
            passed: true,
            attempts: 1,
            files: [file("a.ts")],
            test_files: [],
            loc: 10,
            test_command: ["npm", "test"],
            exit_code: 0,
            duration_ms: 1,
            upstream_build_ids: [],
            interface_digest: digest("a"),
          },
        },
      },
    };
    const next = mustOk(
      recordBuild(legacy, "1.1", {
        ...outcome(true),
        interface_digest: digest("a"),
      }),
    );
    expect(next.nodes["1.1"]?.build?.interface_id).toBe(3);
  });
  it("renews the interface_id when the previous build failed", () => {
    const first = mustOk(
      recordBuild(twoLeaves(), "1.1", {
        ...outcome(false),
        interface_digest: digest("a"),
      }),
    );
    const next = mustOk(
      recordBuild(first, "1.1", {
        ...outcome(true),
        interface_digest: digest("a"),
      }),
    );
    expect(next.nodes["1.1"]?.build?.interface_id).toBe(7);
  });
  it("omits interface fields when the outcome has no digest", () => {
    const next = mustOk(recordBuild(twoLeaves(), "1.1", outcome(true)));
    const build = next.nodes["1.1"]?.build;
    expect(build).not.toHaveProperty("interface_id");
    expect(build).not.toHaveProperty("interface_digest");
    expect(build).not.toHaveProperty("mutation");
  });
});
