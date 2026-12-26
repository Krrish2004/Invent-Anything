import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { z } from "zod";
import type { InventionEvent } from "../../domain/invention/inventionEvents.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { proposeInventionTreeInputSchema } from "../../domain/invention/inventionRequests.js";
import { applyInventionCommand } from "../../domain/invention/inventionMethod.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { proposeInWorkspace } from "./InventionProposalWorkflow.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

type Request = z.output<typeof proposeInventionTreeInputSchema>;

const WS = "/work/space";
const entries = [
  { path: "a/one.ts", loc: 40 },
  { path: "a/two.ts", loc: 60 },
  { path: "b/three.ts", loc: 50 },
  { path: "c/four.ts", loc: 30 },
];
const request = (apply: boolean): Request => ({
  workspace: WS,
  source_dir: "/src",
  strategy: "directory",
  apply,
});
const setup = (withScan = true, ledger = startInvention("Thing", "goal")) => {
  const ledgers = new Map<string, InventionLedger>([[WS, ledger]]);
  const write = vi.fn(async (ws: string, next: InventionLedger) => {
    ledgers.set(ws, next);
    return ok(null);
  });
  const events: InventionEvent[] = [];
  const appendEvent = vi.fn(async (_ws: string, event: InventionEvent) => {
    events.push(event);
    return ok(null);
  });
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write,
    appendEvent,
  };
  const probe = (withScan
    ? { scanSources: async () => ok(entries) }
    : {}) as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, ledgers, write, events, appendEvent };
};

describe("proposeInWorkspace", () => {
  it("previews a proposal without writing anything", async () => {
    const { context, write, appendEvent, ledgers } = setup();
    const before = ledgers.get(WS);
    const result = await proposeInWorkspace(context, request(false));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.proposal?.[0]?.kind).toBe("split");
    expect(result.value.would_refuse).toEqual([]);
    expect(result.value.revision).toBe(before?.revision);
    expect(write).not.toHaveBeenCalled();
    expect(appendEvent).not.toHaveBeenCalled();
    expect(ledgers.get(WS)).toBe(before);
  });

  it("lists the refusal apply would meet on an invention that already has knowledge", async () => {
    const known = applyInventionCommand(startInvention("Thing", "goal"), {
      kind: "record_knowledge",
      node_id: "1",
      knowledge: {
        what_it_is: "x",
        what_it_does: "y",
        sources: [{ basis: "observed", reference: "r" }],
      },
    });
    if (!known.ok) throw new Error(known.error.message);
    const { context, write } = setup(true, known.value);
    const result = await proposeInWorkspace(context, request(false));
    if (!result.ok) throw result.error;
    expect(result.value.would_refuse).toEqual([
      {
        node_id: "1",
        reason: expect.stringContaining("no knowledge or decision"),
      },
    ]);
    expect(write).not.toHaveBeenCalled();
  });

  it("records the proposal on apply: root split, leaves buildable or undecided", async () => {
    const { context, ledgers } = setup();
    const result = await proposeInWorkspace(context, request(true));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const proposal = result.value.proposal ?? [];
    expect(proposal.length).toBeGreaterThan(1);
    const ledger = ledgers.get(WS);
    expect(ledger?.nodes["1"]?.decision?.kind).toBe("split");
    const leaves = proposal.filter((node) => node.kind !== "split");
    expect(leaves.length).toBeGreaterThan(1);
    for (const leaf of leaves)
      expect(["buildable", "undecided"]).toContain(leaf.kind);
    expect(result.value.revision).toBe(ledger?.revision);
  });

  it("appends one event per applied command", async () => {
    const { context, events, appendEvent, ledgers } = setup();
    const start = ledgers.get(WS)?.revision ?? 0;
    const result = await proposeInWorkspace(context, request(true));
    expect(result.ok).toBe(true);
    const end = ledgers.get(WS)?.revision ?? 0;
    expect(events).toHaveLength(end - start);
    expect(appendEvent).toHaveBeenCalledTimes(end - start);
    expect(events.length).toBeGreaterThan(1);
  });

  it("refuses to apply to a non-fresh invention", async () => {
    const { context, write, events } = setup();
    const first = await proposeInWorkspace(context, request(true));
    expect(first.ok).toBe(true);
    const count = events.length;
    write.mockClear();
    const second = await proposeInWorkspace(context, request(true));
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.error).toBeInstanceOf(AnalysisInputError);
    expect(
      JSON.stringify((second.error as AnalysisInputError).issues),
    ).toContain("proposal_needs_fresh_invention");
    expect(write).not.toHaveBeenCalled();
    expect(events).toHaveLength(count);
  });

  it("refuses when the probe cannot scan sources", async () => {
    const { context, write } = setup(false);
    const result = await proposeInWorkspace(context, request(true));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBeInstanceOf(AnalysisInputError);
    expect((result.error as AnalysisInputError).issues?.[0]?.path).toEqual([
      "source_dir",
    ]);
    expect(write).not.toHaveBeenCalled();
  });
});

describe("proposeInWorkspace dependency strategy", () => {
  const SRC = `${WS}/src`;
  const files = ["a.ts", "b.ts", "c.ts"].map((path) => ({ path, loc: 100 }));
  const chain = new Map([
    ["src/c.ts", ["src/b.ts"]],
    ["src/b.ts", ["src/a.ts"]],
    ["src/a.ts", []],
  ]);
  const dependency = (apply: boolean): Request => ({
    ...request(apply),
    source_dir: SRC,
    strategy: "dependency",
  });
  const withProbe = (probe: Partial<InventionBuildProbe>) => {
    const state = setup();
    return {
      ...state,
      context: { ...state.context, probe: probe as InventionBuildProbe },
    };
  };

  it("orders leaves by imports and records depends_on", async () => {
    const imports = vi.fn(async () => ok(chain));
    const { context } = withProbe({
      scanSources: async () => ok(files),
      imports,
    });
    const result = await proposeInWorkspace(context, dependency(false));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(imports).toHaveBeenCalledWith(
      WS,
      ["src/a.ts", "src/b.ts", "src/c.ts"],
      "propose_invention_tree",
    );
    const leaves = (result.value.proposal ?? []).filter(
      (node) => node.kind !== "split",
    );
    expect(leaves.length).toBe(3);
    expect(leaves[0]?.depends_on ?? []).toEqual([]);
    expect(leaves[1]?.depends_on).toEqual([leaves[0]?.node_id]);
    expect(leaves[2]?.depends_on).toEqual([leaves[1]?.node_id]);
  });

  it("applies a dependency proposal into a fresh invention", async () => {
    const { context, ledgers } = withProbe({
      scanSources: async () => ok(files),
      imports: async () => ok(chain),
    });
    const result = await proposeInWorkspace(context, dependency(true));
    expect(result.ok, String(!result.ok && result.error)).toBe(true);
    expect(ledgers.get(WS)?.nodes["1"]?.decision?.kind).toBe("split");
  });

  it("falls back to directory when the probe cannot read imports", async () => {
    const { context } = withProbe({ scanSources: async () => ok(files) });
    const result = await proposeInWorkspace(context, dependency(false));
    expect(result.ok && result.value.proposal?.length).toBeGreaterThan(0);
    expect(result.ok && result.value.limitations?.[0]).toContain(
      "fell back to the directory strategy",
    );
  });

  it("falls back to directory when source_dir is outside the workspace", async () => {
    const imports = vi.fn(async () => ok(chain));
    const { context } = withProbe({
      scanSources: async () => ok(files),
      imports,
    });
    const result = await proposeInWorkspace(context, {
      ...dependency(false),
      source_dir: "/elsewhere/src",
    });
    expect(result.ok).toBe(true);
    expect(imports).not.toHaveBeenCalled();
    expect(result.ok && result.value.limitations).toHaveLength(1);
  });

  it("passes import scan failures through", async () => {
    const failure = new AnalysisInputError("x", { userMessage: "boom" });
    const { context } = withProbe({
      scanSources: async () => ok(files),
      imports: async () => err(failure),
    });
    const result = await proposeInWorkspace(context, dependency(false));
    expect(result.ok ? undefined : result.error).toBe(failure);
  });
});
