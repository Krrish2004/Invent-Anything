import { describe, expect, it } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { HardenedLeaf } from "../../domain/invention/inventionHardenRounds.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import { reverifyInventionInputSchema } from "../../domain/invention/inventionReverifyRequests.js";
import { err, ok } from "../../domain/result.js";
import {
  BUILDER,
  LEDGER,
  WS,
  briefOf,
  hardenFake,
  hardenRequest,
} from "./InventionHardenWorkflow.fixture.js";
import {
  strengthenRound,
  type HardenMemory,
  type HardenSite,
  type HardenWork,
} from "./InventionHardenWorkflowRound.js";

const OTHER = "b".repeat(64);
const SPEND = { usd: 1.5, runs: 1, input_tokens: 10, output_tokens: 20 };
const CANCELLED_REBUILD =
  "The run was cancelled before the rebuild that follows a strengthening; call reverify_invention.";

/** The site of a call on the fake workspace, with an empty memory. */
const setup = (over: Record<string, unknown> = {}, signal?: AbortSignal) => {
  const fake = hardenFake([]);
  const site: HardenSite = {
    context: fake.context,
    request: hardenRequest(over),
    signal,
    ports: fake.ports,
    builder: BUILDER,
    command: ["builder"],
    rebuild: reverifyInventionInputSchema.parse({
      workspace: WS,
      keep_going: true,
      limit: 500,
    }),
  };
  const memory: HardenMemory = {
    leaves: [],
    killedBefore: new Map(),
    broken: new Set(),
    notes: [],
  };
  return { ...fake, site, memory };
};

/** The work of a survey that found these leaves weak: each id with the mutants its tests killed. */
const work = (killed: Record<string, number>): HardenWork => ({
  strengthen: Object.entries(killed).map(([node_id, count]) => ({
    node_id,
    brief: briefOf(node_id, count),
  })),
  killed: new Map(Object.entries(killed)),
});

/** A rebuild result that lists the rebuilt nodes, each with whether it passed. */
const rebuiltResult = (
  rebuilt: Record<string, boolean>,
  extra: { remaining?: string[]; limitations?: string[] } = {},
) =>
  ok({
    ...projectInvention(LEDGER),
    rebuilt: Object.entries(rebuilt).map(([node_id, passed]) => ({
      node_id,
      passed,
    })),
    remaining: extra.remaining ?? [],
    ...(extra.limitations !== undefined && { limitations: extra.limitations }),
  });

const failedLeaf = (node_id: string, spend?: typeof SPEND): HardenedLeaf => ({
  node_id,
  attempts: 1,
  strengthened: false,
  reason: "The strengthened tests fail:",
  ...(spend !== undefined && { spend }),
});

describe("strengthenRound", () => {
  it("hands each weak leaf to the builder in order and remembers what it killed before", async () => {
    const { site, memory, ports } = setup();
    const done = await strengthenRound(
      site,
      memory,
      work({ "1.1": 1, "1.2": 2 }),
    );
    expect(done).toEqual({ strengthened: ["1.1", "1.2"], halted: undefined });
    expect(ports.strengthen.mock.calls.map((call) => call[1])).toEqual([
      {
        workspace: WS,
        node_id: "1.1",
        brief: briefOf("1.1", 1),
        builder: BUILDER,
        command: ["builder"],
      },
      {
        workspace: WS,
        node_id: "1.2",
        brief: briefOf("1.2", 2),
        builder: BUILDER,
        command: ["builder"],
      },
    ]);
    expect(memory.leaves.map((leaf) => leaf.node_id)).toEqual(["1.1", "1.2"]);
    expect([...memory.killedBefore]).toEqual([
      ["1.1", 1],
      ["1.2", 2],
    ]);
    expect(ports.rebuild).toHaveBeenCalledTimes(1);
    expect(ports.rebuild.mock.calls[0]?.[1]).toBe(site.rebuild);
    expect(memory.notes).toEqual([]);
  });

  it("starts no builder for a leaf that failed before or that killed no more mutants", async () => {
    const { site, memory, ports } = setup();
    memory.leaves.push(failedLeaf("1.1"));
    memory.killedBefore.set("1.2", 2);
    const done = await strengthenRound(
      site,
      memory,
      work({ "1.1": 1, "1.2": 2 }),
    );
    expect(done).toEqual({ strengthened: [], halted: undefined });
    expect(ports.strengthen).not.toHaveBeenCalled();
    expect(ports.rebuild).not.toHaveBeenCalled();
    expect(memory.leaves).toHaveLength(1);
  });

  it("starts no builder once the spend of earlier rounds reached max_usd", async () => {
    const { site, memory, ports } = setup({ max_usd: 1 });
    memory.leaves.push(failedLeaf("1.2", SPEND));
    const done = await strengthenRound(site, memory, work({ "1.1": 1 }));
    expect(done).toEqual({ strengthened: [], halted: "budget" });
    expect(ports.strengthen).not.toHaveBeenCalled();
  });

  it("forwards earlier leaf spend to the next leaf's retry budget", async () => {
    const { site, memory, ports } = setup({ max_usd: 2 });
    const spend = { usd: 0.5, runs: 1, input_tokens: 2, output_tokens: 1 };
    memory.leaves.push({
      node_id: "1.2",
      attempts: 1,
      strengthened: true,
      spend,
    });
    await strengthenRound(site, memory, work({ "1.1": 1 }));
    expect(ports.strengthen.mock.calls[0]?.[1].budget).toEqual({
      maxUsd: 2,
      spent: spend,
    });
  });
});

describe("strengthenRound and the rebuild", () => {
  it("keeps the rebuild's lines, counts the waiting nodes and remembers a failed rebuild", async () => {
    const { site, memory, ports } = setup();
    const failed = "Node 1's rebuild ran and its tests failed.";
    memory.broken.add("1.2");
    ports.rebuild.mockResolvedValueOnce(
      rebuiltResult(
        { "1": false, "1.2": true },
        { remaining: ["1"], limitations: [failed] },
      ),
    );
    await strengthenRound(site, memory, work({ "1.1": 1 }));
    expect(memory.notes).toEqual([
      failed,
      "1 node(s) still wait for a rebuild; call reverify_invention.",
    ]);
    expect([...memory.broken]).toEqual(["1"]);
  });

  it("says so when the rebuild cannot run, and keeps the strengthening", async () => {
    const { site, memory, ports } = setup();
    ports.rebuild.mockResolvedValueOnce(
      err(new AnalysisInputError("reverify", { userMessage: "disk gone" })),
    );
    const done = await strengthenRound(site, memory, work({ "1.1": 1 }));
    expect(done.strengthened).toEqual(["1.1"]);
    expect(memory.notes).toEqual([
      "The rebuild that follows a strengthening could not run: disk gone; call reverify_invention.",
    ]);
  });

  it("names a node whose files a builder changed and that the rebuild rebuilt", async () => {
    const { site, memory, ports, digests } = setup();
    ports.strengthen.mockImplementationOnce(async (_context, job) => {
      digests.set("1.2.ts", OTHER);
      return { node_id: job.node_id, attempts: 1, strengthened: true };
    });
    ports.rebuild.mockResolvedValueOnce(rebuiltResult({ "1.2": true }));
    await strengthenRound(site, memory, work({ "1.1": 1 }));
    expect(memory.notes).toEqual([
      "Node 1.2 was rebuilt because its files changed during hardening.",
    ]);
  });

  it("names such a node also when no leaf was strengthened, so nothing was rebuilt", async () => {
    const { site, memory, ports, digests } = setup();
    ports.strengthen.mockImplementationOnce(async () => {
      digests.set("1.2.ts", OTHER);
      return failedLeaf("1.1");
    });
    const done = await strengthenRound(site, memory, work({ "1.1": 1 }));
    expect(done).toEqual({ strengthened: [], halted: undefined });
    expect(ports.rebuild).not.toHaveBeenCalled();
    expect(memory.notes).toEqual([
      "Node 1.2's files changed during hardening and it was not rebuilt; call reverify_invention.",
    ]);
  });

  it("does not name a node whose files differed before the round", async () => {
    const { site, memory, ports, digests } = setup();
    digests.set("1.2.ts", OTHER);
    ports.rebuild.mockResolvedValueOnce(rebuiltResult({ "1.2": true }));
    await strengthenRound(site, memory, work({ "1.1": 1 }));
    expect(memory.notes).toEqual([]);
  });
});

describe("strengthenRound when the run is cancelled", () => {
  it("starts no further builder and skips the rebuild", async () => {
    const controller = new AbortController();
    const { site, memory, ports } = setup({}, controller.signal);
    ports.strengthen.mockImplementationOnce(async (_context, job) => {
      controller.abort();
      return { node_id: job.node_id, attempts: 1, strengthened: true };
    });
    const done = await strengthenRound(
      site,
      memory,
      work({ "1.1": 1, "1.2": 1 }),
    );
    expect(done).toEqual({ strengthened: ["1.1"], halted: "cancelled" });
    expect(ports.strengthen).toHaveBeenCalledTimes(1);
    expect(ports.rebuild).not.toHaveBeenCalled();
    expect(memory.notes).toEqual([CANCELLED_REBUILD]);
  });

  it("ends as cancelled, not as a round without progress, when the last builder run was cut", async () => {
    const controller = new AbortController();
    const { site, memory, ports } = setup({}, controller.signal);
    const cut = { ...failedLeaf("1.1"), reason: "The run was cancelled." };
    ports.strengthen.mockImplementationOnce(async () => {
      controller.abort();
      return cut;
    });
    const done = await strengthenRound(site, memory, work({ "1.1": 1 }));
    expect(done).toEqual({ strengthened: [], halted: "cancelled" });
    expect(memory.leaves).toEqual([cut]);
    expect(memory.notes).toEqual([]);
  });
});
