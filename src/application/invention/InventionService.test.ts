import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { ok } from "../../domain/result.js";
import { InventionService } from "./InventionService.js";
import type { InventionLedgerStore } from "./InventionService.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";

const WS = "/work/space";
const sources = [{ basis: "observed" as const, reference: "r" }];
const passRun: InventionTestRun = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};
const memoryStore = () => {
  const ledgers = new Map<string, InventionLedger>();
  const write = vi.fn(async (ws: string, ledger: InventionLedger) => {
    ledgers.set(ws, ledger);
    return ok(null);
  });
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write,
  };
  return { ledgers, store, write };
};
const memoryProbe = (digests: Map<string, string> = new Map()) => {
  const probe: InventionBuildProbe & {
    measure: ReturnType<typeof vi.fn>;
    runTest: ReturnType<typeof vi.fn>;
  } = {
    measure: vi.fn(async (_ws: string, paths: readonly string[]) =>
      ok(
        paths.map((path) => ({
          path,
          sha256: (digests.get(path) ?? "a").repeat(64),
          loc: 5,
        })),
      ),
    ),
    runTest: vi.fn(async () => ok(passRun)),
  };
  return probe;
};
const setup = () => {
  const memory = memoryStore();
  const probe = memoryProbe();
  return {
    ...memory,
    probe,
    service: new InventionService(memory.store, probe),
  };
};
type Service = InventionService;
const value = <T>(result: { ok: boolean; value?: T; error?: unknown }): T => {
  if (!result.ok) throw new Error(String(result.error));
  return result.value as T;
};
const know = (service: Service, node_id: string) =>
  service.recordKnowledge({
    workspace: WS,
    node_id,
    what_it_is: "x",
    what_it_does: "y",
    sources,
  });
const buildable = (node_id: string, depends_on: string[] = []) => ({
  workspace: WS,
  node_id,
  decision: {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on,
  },
});
const submit = (node_id: string, file: string) => ({
  workspace: WS,
  node_id,
  files: [file],
  test_command: ["true"],
});
const decomposed = async (service: Service) => {
  const accepted = (result: { ok: boolean }) => expect(result.ok).toBe(true);
  accepted(await service.start({ workspace: WS, name: "Thing", goal: "g" }));
  accepted(await know(service, "1"));
  accepted(
    await service.decide({
      workspace: WS,
      node_id: "1",
      decision: {
        kind: "split",
        glue: "join",
        children: [
          { title: "Left", goal: "l" },
          { title: "Right", goal: "r" },
        ],
      },
    }),
  );
  for (const id of ["1.1", "1.2"]) accepted(await know(service, id));
  accepted(await service.decide(buildable("1.1")));
  accepted(await service.decide(buildable("1.2")));
};
const message = (result: { ok: boolean; error?: unknown }) =>
  result.error instanceof AnalysisInputError ? result.error.userMessage : "";

describe("InventionService", () => {
  it("runs a three-node invention to the complete phase", async () => {
    const { service } = setup();
    await decomposed(service);
    const first = value(await service.submitBuild(submit("1.1", "a.ts")));
    expect(first.build?.passed).toBe(true);
    expect(first.node?.status).toBe("complete");
    await service.submitBuild(submit("1.2", "b.ts"));
    const last = value(await service.submitBuild(submit("1", "c.ts")));
    expect(last.phase).toBe("complete");
  });

  it("refuses starting twice, naming the existing invention", async () => {
    const { service } = setup();
    expect(
      (await service.start({ workspace: WS, name: "Thing", goal: "g" })).ok,
    ).toBe(true);
    const again = await service.start({
      workspace: WS,
      name: "Other",
      goal: "g",
    });
    expect(again.ok).toBe(false);
    expect(message(again)).toContain("Thing");
    expect(message(again)).toContain("inspect");
  });

  it("refuses every other call before start", async () => {
    const { service } = setup();
    const calls = [
      know(service, "1"),
      service.decide({
        workspace: WS,
        node_id: "1",
        decision: { kind: "reopen" },
      }),
      service.submitBuild(submit("1", "a.ts")),
      service.inspect({ workspace: WS }),
    ];
    for (const result of await Promise.all(calls)) {
      expect(result.ok).toBe(false);
      expect(message(result)).toContain("start_invention");
    }
  });

  it("turns malformed input into an input error with issues", async () => {
    const { service } = setup();
    const result = await service.start({ workspace: "relative", name: "" });
    expect(result.ok).toBe(false);
    const error = result.ok ? undefined : result.error;
    expect(error).toBeInstanceOf(AnalysisInputError);
    expect(error).toMatchObject({ operation: "start_invention" });
    expect((error as AnalysisInputError).issues.length).toBeGreaterThan(0);
  });

  it("routes dispatch: malformed input is refused under dispatch_invention", async () => {
    const { service } = setup();
    const bad = await service.dispatch({ workspace: WS, limit: 0 });
    expect(bad.ok ? undefined : bad.error).toMatchObject({
      operation: "dispatch_invention",
    });
    const preview = await service.dispatch({ workspace: WS });
    expect(preview.ok).toBe(false);
  });

  it("maps a rule violation and leaves the stored ledger unchanged", async () => {
    const { service, ledgers, write } = setup();
    expect(
      (await service.start({ workspace: WS, name: "Thing", goal: "g" })).ok,
    ).toBe(true);
    const before = ledgers.get(WS);
    const writes = write.mock.calls.length;
    const result = await know(service, "1.2.2");
    expect(result.ok).toBe(false);
    expect(message(result)).toContain("1.2.2");
    expect(ledgers.get(WS)).toBe(before);
    expect(write.mock.calls.length).toBe(writes);
  });

  it("returns ok with a failed build report when the test fails", async () => {
    const { service, probe } = setup();
    await decomposed(service);
    probe.runTest.mockResolvedValueOnce(ok({ ...passRun, exit_code: 1 }));
    const result = value(await service.submitBuild(submit("1.1", "a.ts")));
    expect(result.build?.passed).toBe(false);
    expect(result.node?.status).not.toBe("complete");
  });

  it("lands two concurrent recordKnowledge calls", async () => {
    const { service, ledgers } = setup();
    expect(
      (await service.start({ workspace: WS, name: "Thing", goal: "g" })).ok,
    ).toBe(true);
    await Promise.all([know(service, "1"), know(service, "1")]);
    expect(ledgers.get(WS)?.revision).toBe(3);
  });

  it("returns the summary, tree and node views", async () => {
    const { service } = setup();
    await decomposed(service);
    const summary = value(await service.inspect({ workspace: WS }));
    expect(summary.rows).toBeUndefined();
    const tree = value(await service.inspect({ workspace: WS, view: "tree" }));
    expect(tree.rows?.map((row) => row.node_id)).toEqual(["1", "1.1", "1.2"]);
    const node = value(
      await service.inspect({ workspace: WS, view: "node", node_id: "1.1" }),
    );
    expect(node.detail?.node.node_id).toBe("1.1");
    const missing = await service.inspect({ workspace: WS, view: "node" });
    expect(missing.ok).toBe(false);
  });

  it("reports a node whose file digest changed with verify_files", async () => {
    const memory = memoryStore();
    const digests = new Map<string, string>();
    const service = new InventionService(memory.store, memoryProbe(digests));
    await decomposed(service);
    await service.submitBuild(submit("1.1", "a.ts"));
    const clean = value(
      await service.inspect({ workspace: WS, verify_files: true }),
    );
    expect(clean.modified_nodes).toEqual([]);
    digests.set("a.ts", "b");
    const dirty = value(
      await service.inspect({ workspace: WS, verify_files: true }),
    );
    expect(dirty.modified_nodes).toEqual(["1.1"]);
  });

  it("passes the progress callback to long operations, and works without one", async () => {
    const events: { operation: string }[] = [];
    let listeningCount = 0;
    for (const listening of [true, false]) {
      if (!listening) listeningCount = events.length;
      const memory = memoryStore();
      const digests = new Map<string, string>();
      const service = new InventionService(
        memory.store,
        memoryProbe(digests),
        listening ? (event) => events.push(event) : undefined,
      );
      await decomposed(service);
      await service.submitBuild(submit("1.1", "a.ts"));
      digests.set("a.ts", "b");
      const result = value(await service.reverify({ workspace: WS, limit: 5 }));
      expect(result.phase).toBeDefined();
      if (listening) expect(events.length).toBeGreaterThan(0);
      else expect(events.length).toBe(listeningCount);
    }
    expect(events.every((e) => e.operation === "reverify_invention")).toBe(
      true,
    );
  });
});

describe("InventionService withProgress", () => {
  it("withProgress returns a working service that shares the store and reports progress", async () => {
    const memory = memoryStore();
    const digests = new Map<string, string>();
    const base = new InventionService(memory.store, memoryProbe(digests));
    await decomposed(base);
    await base.submitBuild(submit("1.1", "a.ts"));
    digests.set("a.ts", "b");
    const events: { operation: string }[] = [];
    const derived = base.withProgress((event) => events.push(event));
    expect(derived).toBeInstanceOf(InventionService);
    expect(derived).not.toBe(base);
    const result = value(await derived.reverify({ workspace: WS, limit: 5 }));
    expect(result.phase).toBeDefined();
    expect(events.length).toBeGreaterThan(0);
  });
});
