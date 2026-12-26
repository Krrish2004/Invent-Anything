import { describe, expect, it, vi } from "vitest";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { ok } from "../../domain/result.js";
import { adoptInWorkspace } from "./InventionAdoptWorkflow.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const WS = "/work/my-project";
const FILES = ["src/a.ts", "src/b.ts", "src/c.ts"];
const passRun: InventionTestRun = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};
const GRAPH: [string, string[]][] = [
  ["src/b.ts", ["src/a.ts"]],
  ["src/c.ts", ["src/b.ts"]],
  ["src/a.test.ts", ["src/a.ts"]],
  ["src/b.test.ts", ["src/b.ts"]],
  ["src/c.test.ts", ["src/c.ts"]],
  ["src/d.test.ts", ["src/d.ts"]],
];
const LONG = `src/${"d".repeat(1100)}.ts`;
type Over = {
  tests?: string[];
  loc?: (path: string) => number;
  signature?: (path: string) => string;
};

const setup = (over: Over = {}) => {
  const ledgers = new Map<string, InventionLedger>();
  const write = vi.fn(async (ws: string, ledger: InventionLedger) => {
    ledgers.set(ws, ledger);
    return ok(null);
  });
  const appendEvent = vi.fn(async () => ok(null));
  const writeConfig = vi.fn(async () => ok(null));
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write,
    appendEvent,
    readConfig: async () => ok({ test_runner: { command: ["run-tests"] } }),
    writeConfig,
  };
  const probe = {
    measure: async (_ws: string, paths: readonly string[]) =>
      ok(
        paths.map((path) => ({
          path,
          sha256: "a".repeat(64),
          loc: over.loc?.(path) ?? 60,
        })),
      ),
    runTest: vi.fn(async () => ok(passRun)),
    imports: async (_ws: string, paths: readonly string[]) =>
      ok(new Map(GRAPH.filter(([path]) => paths.includes(path)))),
    listTests: async () =>
      ok(over.tests ?? ["src/a.test.ts", "src/b.test.ts", "src/c.test.ts"]),
    describeSource: async (_ws: string, paths: readonly string[]) =>
      ok(
        paths.map((path) => ({
          path,
          doc: "Does a thing.",
          exports: [
            { signature: over.signature?.(path) ?? "run(): void", doc: "Run." },
          ],
          imports: [],
        })),
      ),
  } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, write, appendEvent, writeConfig };
};
const preview = (context: InventionServiceContext, files = FILES) =>
  adoptInWorkspace(context, {
    workspace: WS,
    files,
    apply: false,
    build: false,
    require_red: false,
    concurrency: 1,
  } as never);

describe("bootstrap adopt preview", () => {
  it("lists nothing when apply would succeed", async () => {
    const result = await preview(setup().context);
    if (!result.ok) throw result.error;
    expect(result.value.would_refuse).toEqual([]);
  });

  it("lists a leaf without tests, an oversized file and a schema break by node", async () => {
    const { context, write, appendEvent, writeConfig } = setup({
      tests: ["src/c.test.ts"],
      loc: (path) => (path === "src/c.ts" ? 300 : 60),
    });
    const result = await preview(context, [...FILES, LONG]);
    if (!result.ok) throw result.error;
    const refusals = result.value.would_refuse ?? [];
    expect(refusals).toContainEqual({
      node_id: expect.any(String),
      reason: "no tests discovered; write src/a.test.ts",
    });
    expect(refusals.some((r) => r.reason.includes("src/c.ts has 300"))).toBe(
      true,
    );
    expect(
      refusals.filter((r) => r.reason.startsWith("ledger invalid")),
    ).not.toHaveLength(0);
    const ids = new Set(result.value.proposal?.map((n) => n.node_id));
    for (const refusal of refusals) expect(ids.has(refusal.node_id)).toBe(true);
    expect(write).not.toHaveBeenCalled();
    expect(appendEvent).not.toHaveBeenCalled();
    expect(writeConfig).not.toHaveBeenCalled();
  });
});

describe("adopt preview into an existing tree", () => {
  const withTree = async (over: Over) => {
    const first = setup();
    const started = await adoptInWorkspace(first.context, {
      workspace: WS,
      files: FILES,
      apply: true,
      build: false,
      require_red: false,
      concurrency: 1,
    } as never);
    if (!started.ok) throw started.error;
    first.write.mockClear();
    const second = setup(over);
    return {
      context: { ...second.context, store: first.context.store },
      write: first.write,
    };
  };
  const previewNew = (context: InventionServiceContext) =>
    adoptInWorkspace(context, {
      workspace: WS,
      files: ["src/d.ts"],
      apply: false,
      build: false,
      require_red: false,
      concurrency: 1,
    } as never);

  it("dry-runs the insert and decide commands and writes nothing", async () => {
    const { context, write } = await withTree({
      tests: ["src/a.test.ts", "src/d.test.ts"],
    });
    const result = await previewNew(context);
    if (!result.ok) throw result.error;
    expect(result.value.would_refuse).toEqual([]);
    expect(result.value.placements).toHaveLength(1);
    expect(write).not.toHaveBeenCalled();
  });

  it("lists a new leaf without tests", async () => {
    const { context } = await withTree({ tests: ["src/a.test.ts"] });
    const result = await previewNew(context);
    if (!result.ok) throw result.error;
    expect(result.value.would_refuse).toEqual([
      {
        node_id: result.value.placements?.[0]?.leaf_id,
        reason: "no tests discovered; write src/d.test.ts",
      },
    ]);
  });
});
