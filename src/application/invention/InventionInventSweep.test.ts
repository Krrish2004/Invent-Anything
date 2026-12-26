import { describe, expect, it, vi } from "vitest";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { err, ok } from "../../domain/result.js";
import type { Replans } from "./InventionInventReplan.js";
import {
  baselineOf,
  rememberSuperseded,
  sweepSuperseded,
} from "./InventionInventSweep.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

const node = (id: string, decision: unknown, build: unknown = null) =>
  ({
    node_id: id,
    title: "t",
    goal: "g",
    knowledge: null,
    decision,
    build,
  }) as InventionNode;
const buildable = (files: string[]) => ({ kind: "buildable", files });
const measured = (path: string) => ({ path, sha256: "a".repeat(64), loc: 1 });
const failed = (files: string[], tests: string[] = []) => ({
  passed: false,
  files: files.map(measured),
  test_files: tests.map(measured),
});
const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});

const setup = (ledgers: InventionLedger[], present: string[]) => {
  const reads = [...ledgers];
  const removeFiles = vi.fn(async (_w: string, paths: readonly string[]) =>
    ok(paths),
  );
  const context = {
    store: {
      read: vi.fn(async () => ok(reads.length > 1 ? reads.shift() : reads[0])),
    },
    probe: {
      listFiles: vi.fn(async () => ok(present)),
      measure: async (_ws: string, paths: readonly string[]) =>
        ok(paths.map(measured)),
      removeFiles,
    },
  } as unknown as InventionServiceContext;
  const replans: Replans = {
    previous: new Map(),
    counts: new Map(),
    baseline: new Set(["pre.ts"]),
  };
  return { context, replans, removeFiles };
};

const old = ledgerOf(
  node(
    "1",
    buildable(["src/a.ts", "test/old.test.ts", "pre.ts", "src/shared.ts"]),
    failed(["src/a.ts", "pre.ts", "src/shared.ts"], ["test/old.test.ts"]),
  ),
  node("2", buildable(["src/shared.ts"]), failed(["src/shared.ts"])),
);
const reopened = ledgerOf(
  node("1", buildable(["src/b.ts"])),
  node("2", buildable(["src/shared.ts"])),
);
const files = [
  "src/a.ts",
  "test/old.test.ts",
  "pre.ts",
  "src/shared.ts",
  "src/b.ts",
];

describe("sweepSuperseded", () => {
  it("keeps a planned file first created by a worker after dispatch", async () => {
    const plan = ledgerOf(node("1", buildable(["late.ts"])));
    const present: string[] = [];
    const { context, replans, removeFiles } = setup([plan, reopened], present);
    await rememberSuperseded(context, "/ws", replans, { node_id: "1" });
    present.push("late.ts");
    expect(await sweepSuperseded(context, "/ws", replans)).toEqual([]);
    expect(removeFiles).not.toHaveBeenCalled();
  });

  it("sweeps only the unchanged output of a failed build", async () => {
    const { context, replans } = setup([old, reopened], files);
    await rememberSuperseded(context, "/ws", replans, { node_id: "1" });
    const probe = {
      ...context.probe,
      measure: async (_ws: string, paths: readonly string[]) =>
        ok(
          paths.map((path) =>
            path === "src/a.ts"
              ? { ...measured(path), sha256: "b".repeat(64) }
              : measured(path),
          ),
        ),
    };
    const result = await sweepSuperseded({ ...context, probe }, "/ws", replans);
    expect(result).toEqual(["test/old.test.ts"]);
  });

  it("keeps a named frame claimed implicitly by the replacement plan", async () => {
    const frame = "tests/boot_uart.screen.frame";
    const paths = ["old.c", frame];
    const before = ledgerOf(node("1", buildable(paths), failed(paths)));
    const after = ledgerOf(node("1", buildable(["arch/uart.c"])));
    const { context, replans } = setup([before, after], ["old.c", frame]);
    await rememberSuperseded(context, "/ws", replans, { node_id: "1" });
    expect(await sweepSuperseded(context, "/ws", replans)).toEqual(["old.c"]);
  });

  it("never reclaims a path that dispatch left unattributed or already removed", async () => {
    const { context, replans, removeFiles } = setup([old, reopened], files);
    await rememberSuperseded(context, "/ws", replans, {
      node_id: "1",
      unattributed: ["src/a.ts"],
      removed: ["test/old.test.ts"],
    });
    expect(await sweepSuperseded(context, "/ws", replans)).toEqual([]);
    expect(removeFiles).not.toHaveBeenCalled();
  });

  it("removes an earlier attempt's unplanned files and lists them", async () => {
    const { context, replans, removeFiles } = setup([old, reopened], files);
    await rememberSuperseded(context, "/ws", replans, { node_id: "1" });
    const removed = await sweepSuperseded(context, "/ws", replans);
    expect(removed).toEqual(["src/a.ts", "test/old.test.ts"]);
    expect(replans.removed).toEqual(removed);
    expect(removeFiles).toHaveBeenCalledTimes(1);
  });

  it("keeps files another node owns, pre-existing files and the new plan", async () => {
    const { context, replans } = setup([old, reopened], files);
    await rememberSuperseded(context, "/ws", replans, { node_id: "1" });
    const removed = await sweepSuperseded(context, "/ws", replans);
    expect(removed).not.toContain("src/shared.ts");
    expect(removed).not.toContain("pre.ts");
    expect(removed).not.toContain("src/b.ts");
  });

  it("waits until the leaf has a new decision", async () => {
    const open = ledgerOf(
      node("1", null),
      node("2", buildable(["src/shared.ts"])),
    );
    const { context, replans, removeFiles } = setup([old, open], files);
    await rememberSuperseded(context, "/ws", replans, { node_id: "1" });
    expect(await sweepSuperseded(context, "/ws", replans)).toEqual([]);
    expect(removeFiles).not.toHaveBeenCalled();
    expect(replans.superseded?.has("1")).toBe(true);
  });

  it("removes nothing without a baseline", async () => {
    const { context, replans, removeFiles } = setup([old, reopened], files);
    await rememberSuperseded(context, "/ws", replans, { node_id: "1" });
    replans.baseline = undefined;
    expect(await sweepSuperseded(context, "/ws", replans)).toEqual([]);
    expect(removeFiles).not.toHaveBeenCalled();
  });
});

describe("baselineOf", () => {
  const contextFor = (listFiles: unknown) =>
    ({ probe: { listFiles } }) as unknown as InventionServiceContext;

  it("returns the listed files with leading ./ removed", async () => {
    const listFiles = vi.fn(async () => ok(["./a.ts", "././b/c.ts", "d.ts"]));
    const base = await baselineOf(contextFor(listFiles), "/ws");
    expect([...(base ?? [])]).toEqual(["a.ts", "b/c.ts", "d.ts"]);
    expect(listFiles).toHaveBeenCalledWith("/ws", "invent");
  });

  it("is undefined when listing fails or is unavailable", async () => {
    const failed = vi.fn(async () => err({ message: "no" }));
    expect(await baselineOf(contextFor(failed), "/ws")).toBeUndefined();
    expect(await baselineOf(contextFor(undefined), "/ws")).toBeUndefined();
  });
});

describe("sweepSuperseded guards and bookkeeping", () => {
  it("does nothing, not even listing, when nothing was superseded", async () => {
    const { context, replans, removeFiles } = setup([old, reopened], files);
    replans.superseded = new Map();
    expect(await sweepSuperseded(context, "/ws", replans)).toEqual([]);
    expect(context.probe.listFiles).not.toHaveBeenCalled();
    expect(removeFiles).not.toHaveBeenCalled();
  });

  it("forgets a swept leaf and keeps one still waiting", async () => {
    const half = ledgerOf(node("1", buildable(["src/b.ts"])), node("2", null));
    // Each leaf reads its failed build before the sweep sees the new decisions.
    const { context, replans } = setup([old, old, half], files);
    await rememberSuperseded(context, "/ws", replans, { node_id: "1" });
    await rememberSuperseded(context, "/ws", replans, { node_id: "2" });
    expect([...(replans.superseded?.keys() ?? [])]).toEqual(["1", "2"]);
    await sweepSuperseded(context, "/ws", replans);
    expect([...(replans.superseded?.keys() ?? [])]).toEqual(["2"]);
  });

  it("empties the pending map once every leaf is swept", async () => {
    const { context, replans } = setup([old, reopened], files);
    await rememberSuperseded(context, "/ws", replans, { node_id: "1" });
    await sweepSuperseded(context, "/ws", replans);
    expect(replans.superseded?.size).toBe(0);
  });
});
