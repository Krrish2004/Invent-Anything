import { describe, expect, it, vi } from "vitest";
import type { InventionEvent } from "../../domain/invention/inventionEvents.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { ok } from "../../domain/result.js";
import { ensureRunner } from "./InventionAdoptRunner.js";
import { adoptInWorkspace } from "./InventionAdoptWorkflow.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const WS = "/work/my-project";
const FILES = ["src/a.ts", "src/b.ts"];
const passRun: InventionTestRun = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};
type Pkg = { ecosystem: string; name: string; version: string };

const setup = (imports?: Map<string, Pkg[]>) => {
  const ledgers = new Map<string, InventionLedger>();
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write: async (ws, ledger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    appendEvent: async (_ws: string, _event: InventionEvent) => ok(null),
    readConfig: async () => ok({ test_runner: { command: ["run-tests"] } }),
    writeConfig: async () => ok(null),
  };
  const pinOf = vi.fn(async () =>
    ok({ digest: "b".repeat(64), detail: "lock" }),
  );
  const probe = {
    measure: async (_ws: string, paths: readonly string[]) =>
      ok(paths.map((path) => ({ path, sha256: "a".repeat(64), loc: 200 }))),
    runTest: vi.fn(async () => ok(passRun)),
    imports: async (_ws: string, paths: readonly string[]) =>
      ok(new Map(paths.map((p) => [p, [] as string[]]))),
    listTests: async () => ok(["src/a.test.ts", "src/b.test.ts"]),
    describeSource: async (_ws: string, paths: readonly string[]) =>
      ok(
        paths.map((path) => ({ path, doc: "Does.", exports: [], imports: [] })),
      ),
    pinOf,
    ...(imports === undefined
      ? {}
      : { packageImports: async () => ok(imports) }),
  } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, ledgers, pinOf };
};
const request = (over: Record<string, unknown> = {}) =>
  ({
    workspace: WS,
    files: FILES,
    apply: true,
    build: true,
    require_red: false,
    concurrency: 1,
    ...over,
  }) as never;
const zod = { ecosystem: "npm", name: "zod", version: "4.0.0" };
const vitest = { ecosystem: "npm", name: "vitest", version: "3.0.0" };
const imports = () =>
  new Map<string, Pkg[]>([
    ["src/a.ts", [zod]],
    ["src/b.ts", [zod, vitest]],
  ]);

describe("adopt externals", () => {
  it("lays the existing subtree first and source leaves depend on it", async () => {
    const { context, ledgers } = setup(imports());
    const result = await adoptInWorkspace(context, request({ build: false }));
    if (!result.ok) throw result.error;
    const nodes = (ledgers.get(WS) as InventionLedger).nodes;
    expect(nodes["1"]?.decision?.kind).toBe("split");
    expect(nodes["1.1"]?.title).toBe("Existing software");
    expect(nodes["1.1.1"]?.title).toBe("vitest");
    expect(nodes["1.1.2"]?.decision).toMatchObject({
      kind: "buildable",
      existing: { source: { kind: "package", name: "zod", version: "4.0.0" } },
      estimated_loc: 1,
      depends_on: [],
    });
    expect(nodes["1.1.2"]?.knowledge?.what_it_is).toBe("npm package zod 4.0.0");
    const sourceLeaves = Object.values(nodes).filter(
      (n) =>
        n.node_id.startsWith("1.2") &&
        n.decision?.kind === "buildable" &&
        (n.decision.files ?? []).includes("src/a.ts"),
    );
    expect(sourceLeaves).toHaveLength(1);
    expect(sourceLeaves[0]?.decision).toMatchObject({
      depends_on: expect.arrayContaining(["1.1.2"]),
    });
  });

  it("pins every package leaf when building", async () => {
    const { context, ledgers, pinOf } = setup(imports());
    const result = await adoptInWorkspace(context, request());
    if (!result.ok) throw result.error;
    const nodes = (ledgers.get(WS) as InventionLedger).nodes;
    for (const id of ["1.1.1", "1.1.2"]) {
      expect(nodes[id]?.build?.passed).toBe(true);
      expect(nodes[id]?.build?.pin?.digest).toBe("b".repeat(64));
    }
    expect(pinOf).toHaveBeenCalled();
    expect(result.value.remaining).toEqual([]);
  });

  it("a single package is the leaf 1.1 itself", async () => {
    const { context, ledgers } = setup(new Map([["src/a.ts", [zod]]]));
    const result = await adoptInWorkspace(context, request({ build: false }));
    if (!result.ok) throw result.error;
    const nodes = (ledgers.get(WS) as InventionLedger).nodes;
    expect(nodes["1.1"]?.decision).toMatchObject({ kind: "buildable" });
    expect(nodes["1.1.1"]).toBeUndefined();
  });

  it("changes nothing when no file imports a package", async () => {
    const plain = setup();
    const empty = setup(new Map());
    const a = await adoptInWorkspace(plain.context, request({ build: false }));
    const b = await adoptInWorkspace(empty.context, request({ build: false }));
    if (!a.ok || !b.ok) throw new Error("adopt failed");
    expect(
      Object.keys((empty.ledgers.get(WS) as InventionLedger).nodes),
    ).toEqual(Object.keys((plain.ledgers.get(WS) as InventionLedger).nodes));
    expect(b.value.proposal).toEqual(a.value.proposal);
  });

  it("previews the same layout and checks the package leaves", async () => {
    const { context, ledgers } = setup(imports());
    const result = await adoptInWorkspace(context, request({ apply: false }));
    if (!result.ok) throw result.error;
    expect(ledgers.size).toBe(0);
    const ids = (result.value.proposal ?? []).map((n) => n.node_id);
    expect(ids.slice(0, 4)).toEqual(["1", "1.1", "1.1.1", "1.1.2"]);
    expect(result.value.would_refuse).toEqual([]);
  });

  describe("ensureRunner", () => {
    const withFacts = (
      readConfig: unknown,
      runnerFacts: unknown,
    ): {
      context: InventionServiceContext;
      facts: ReturnType<typeof vi.fn>;
    } => {
      const { context } = setup();
      const facts = vi.fn(async () => ok({}));
      return {
        facts,
        context: {
          ...context,
          store: { ...context.store, readConfig } as never,
          probe: { ...context.probe, runnerFacts } as never,
        },
      };
    };
    const noConfig = async () => ok({});

    it("returns [] and detects nothing without readConfig or runnerFacts", async () => {
      const facts = vi.fn(async () => ok({}));
      const a = withFacts(undefined, facts);
      const read = vi.fn(noConfig);
      const noProbe = withFacts(read, undefined);
      expect(await ensureRunner(a.context, WS, true)).toEqual(ok([]));
      expect(facts).not.toHaveBeenCalled();
      expect(await ensureRunner(noProbe.context, WS, true)).toEqual(ok([]));
      expect(read).not.toHaveBeenCalled();
    });
    it("passes a failing readConfig through as the error", async () => {
      const failure = { ok: false, error: new Error("unreadable") };
      const facts = vi.fn(async () => ok({}));
      const { context } = withFacts(async () => failure, facts);
      const result = await ensureRunner(context, WS, true);
      expect(result).toBe(failure);
      expect(facts).not.toHaveBeenCalled();
    });

    it("returns [] without detection when a runner already exists", async () => {
      const facts = vi.fn(async () => ok({}));
      const { context } = withFacts(
        async () => ok({ test_runner: { command: ["run-tests"] } }),
        facts,
      );
      expect(await ensureRunner(context, WS, true)).toEqual(ok([]));
      expect(facts).not.toHaveBeenCalled();
    });

    it("detects when a config exists without a runner", async () => {
      const facts = vi.fn(async () =>
        ok({ files: [], packageJson: { devDependencies: { vitest: "3" } } }),
      );
      const { context } = withFacts(noConfig, facts);
      const result = await ensureRunner(context, WS, false);
      expect(result).toEqual(
        ok(["package.json lists vitest in devDependencies"]),
      );
      expect(facts).toHaveBeenCalledTimes(1);
    });
  });
});
