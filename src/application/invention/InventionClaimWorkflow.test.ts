import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionClaim } from "../../domain/invention/inventionClaims.js";
import { ownerAgent } from "../../domain/invention/inventionRunOwners.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { err, ok } from "../../domain/result.js";
import { claimInWorkspace } from "./InventionClaimWorkflow.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const WS = "/work/space";
const NOW = new Date("2026-01-01T00:00:00.000Z");
const knowledge = {
  what_it_is: "x",
  what_it_does: "y",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const leaf = (id: string): InventionNode => ({
  node_id: id,
  title: `Leaf ${id}`,
  goal: "g",
  knowledge,
  decision: {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
  },
  build: null,
});
const root: InventionNode = {
  node_id: "1",
  title: "root",
  goal: "g",
  knowledge,
  decision: { kind: "split", glue: "glue" },
  build: null,
};
const ledger: InventionLedger = {
  format: "rea.invention-ledger",
  version: 1,
  name: "test",
  revision: 2,
  nodes: { "1": root, "1.1": leaf("1.1"), "1.2": leaf("1.2") },
};
const claim = (
  node_id: string,
  agent: string,
  expires = "2026-01-01T01:00:00.000Z",
): InventionClaim => ({
  node_id,
  agent,
  claimed_at: "2025-12-31T23:00:00.000Z",
  expires_at: expires,
});
const request = (over: Record<string, unknown> = {}) => ({
  workspace: WS,
  agent: "a1",
  release: false,
  ttl_ms: 60_000,
  ...over,
});
const setup = (initial: InventionClaim[] = [], withClaims = true) => {
  const writeClaims = vi.fn(async () => ok(null));
  const store: InventionLedgerStore = {
    read: async () => ok(ledger),
    write: async () => ok(null),
    ...(withClaims && {
      readClaims: async () => ok(initial),
      writeClaims,
    }),
  };
  const context: InventionServiceContext = {
    store,
    probe: {} as unknown as InventionBuildProbe,
    queue: new WorkspaceQueue(),
  };
  return { context, writeClaims };
};
const run = (context: InventionServiceContext, over = {}) =>
  claimInWorkspace(context, request(over), () => NOW);

describe("claimInWorkspace", () => {
  it("reclaims a confirmed dead dispatch claim in the same locked write", async () => {
    const owner = { pid: 17, started: "345" };
    const { context, writeClaims } = setup([
      claim("1.1", ownerAgent(owner, 1)),
      claim("1.2", "manual"),
    ]);
    const probe = { ...context.probe, ownerAlive: async () => false };
    const result = await run({ ...context, probe }, { node_id: "1.1" });
    if (!result.ok) throw result.error;
    expect(result.value.claims?.map(({ agent }) => agent)).toEqual([
      "manual",
      "a1",
    ]);
    expect(writeClaims).toHaveBeenCalledTimes(1);
  });

  it("keeps a claim when the process generation cannot be confirmed", async () => {
    const { context, writeClaims } = setup([
      claim("1.1", "ia-dispatch-17-345-1"),
    ]);
    const probe = {
      ...context.probe,
      ownerAlive: async () => {
        throw new Error("unavailable");
      },
    };
    const result = await run({ ...context, probe }, { node_id: "1.1" });
    expect(result.ok).toBe(false);
    expect(writeClaims).not.toHaveBeenCalled();
  });

  it("keeps a live dispatch claim past its lease and still expires manual claims", async () => {
    const past = "2025-12-31T23:59:00.000Z";
    const held = claim("1.1", "ia-dispatch-17-345-1", past);
    const { context, writeClaims } = setup([held, claim("1.2", "old", past)]);
    const probe = { ...context.probe, ownerAlive: async () => true };
    const service = { ...context, probe };
    expect((await run(service, { node_id: "1.1" })).ok).toBe(false);
    expect(writeClaims).not.toHaveBeenCalled();
    const result = await run(service);
    if (!result.ok) throw result.error;
    expect(result.value.claim?.node_id).toBe("1.2");
    expect(result.value.claims).toContainEqual(held);
    expect(writeClaims).toHaveBeenCalledWith(
      WS,
      [held, result.value.claim],
      "claim_invention_node",
    );
  });

  it("claims the first free ready node and returns its brief", async () => {
    const { context, writeClaims } = setup();
    const result = await run(context);
    if (!result.ok) throw result.error;
    expect(result.value.claim).toMatchObject({ node_id: "1.1", agent: "a1" });
    expect(result.value.claims).toHaveLength(1);
    expect(result.value.brief).toContain("1.1");
    expect(writeClaims).toHaveBeenCalledTimes(1);
  });

  it("claims a named node and skips nodes held by another agent", async () => {
    const { context } = setup([claim("1.1", "other")]);
    const result = await run(context);
    expect(result.ok && result.value.claim?.node_id).toBe("1.2");
    const named = await run(context, { node_id: "1.1" });
    expect(named.ok).toBe(false);
  });

  it("refuses with nothing_to_claim and writes nothing", async () => {
    const { context, writeClaims } = setup([
      claim("1.1", "o"),
      claim("1.2", "o"),
    ]);
    const result = await run(context);
    expect(result.ok).toBe(false);
    expect(writeClaims).not.toHaveBeenCalled();
  });

  it("releases the agent's claim without a brief", async () => {
    const { context, writeClaims } = setup([claim("1.1", "a1")]);
    const result = await run(context, { release: true, node_id: "1.1" });
    if (!result.ok) throw result.error;
    expect(result.value.claim).toBeUndefined();
    expect(result.value.brief).toBeUndefined();
    expect(result.value.claims).toEqual([]);
    expect(writeClaims).toHaveBeenCalledWith(WS, [], "claim_invention_node");
  });

  it("refuses to release another agent's claim", async () => {
    const { context } = setup([claim("1.1", "other")]);
    const result = await run(context, { release: true, node_id: "1.1" });
    expect(result.ok).toBe(false);
  });

  it("asks for claim store support", async () => {
    const result = await run(setup([], false).context);
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisInputError);
  });

  it("passes a claims read failure through", async () => {
    const { context } = setup();
    const failure = new AnalysisInputError("r", { userMessage: "bad" });
    const failing: InventionServiceContext = {
      ...context,
      store: {
        ...context.store,
        readClaims: async () => err(failure as never),
      },
    };
    expect(await run(failing)).toEqual(err(failure));
  });
});
