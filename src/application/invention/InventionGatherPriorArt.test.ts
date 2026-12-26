import { describe, expect, it, vi } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionPriorArt } from "../../domain/invention/inventionMaintenanceResults.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { priorArtWords } from "../../domain/invention/inventionPriorArtWords.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { wantsOnlyPriorArt } from "./InventionGatherPriorArt.js";
import { gatherInWorkspace } from "./InventionGatherWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const WS = "/work/space";
const art: InventionPriorArt = {
  source: {
    kind: "tool",
    name: "jq",
    version_command: ["jq", "--version"],
    version: "1.7",
  },
  provides: "JSON processor",
  why: "on PATH",
};

const setup = (
  probe: Partial<InventionBuildProbe>,
  registries?: ("npm" | "github")[],
  ledger: InventionLedger = startInvention(
    "Order book matcher",
    "Match the orders of the book fast",
  ),
) => {
  const write = vi.fn(async () => ok(null));
  const store = {
    read: async () => ok(ledger),
    write,
    ...(registries === undefined
      ? {}
      : { readConfig: async () => ok({ registries }) }),
  } as unknown as InventionLedgerStore;
  const context: InventionServiceContext = {
    store,
    probe: probe as InventionBuildProbe,
    queue: new WorkspaceQueue(),
  };
  return { context, write };
};

const gather = (
  context: InventionServiceContext,
  over: Record<string, unknown>,
) =>
  gatherInWorkspace(
    context,
    { workspace: WS, node_id: "1", apply: false, ...over } as never,
    undefined,
    vi.fn() as never,
  );

describe("priorArtWords", () => {
  it("lowercases, drops stop words and short words, dedupes and caps at six", () => {
    expect(
      priorArtWords("The Order-Book!", "order matching with an ox for books"),
    ).toEqual(["order", "book", "matching", "books"]);
    expect(
      priorArtWords("alpha beta gamma delta", "epsilon zeta eta theta"),
    ).toEqual(["alpha", "beta", "gamma", "delta", "epsilon", "zeta"]);
  });
});

describe("gather with prior_art", () => {
  it("returns only the projection and prior art, writing nothing", async () => {
    const priorArt = vi.fn(async () => ok([art]));
    const { context, write } = setup({ priorArt }, ["npm"]);
    const result = await gather(context, { prior_art: true });
    if (!result.ok) throw result.error;
    expect(result.value.prior_art).toEqual([art]);
    expect(result.value.gathered).toBeUndefined();
    expect(write).not.toHaveBeenCalled();
    expect(priorArt).toHaveBeenCalledWith(
      WS,
      {
        words: ["order", "book", "matcher", "match", "orders", "fast"],
        registries: ["npm"],
      },
      "gather_invention_knowledge",
    );
  });

  it("passes no registries when the config has none", async () => {
    const priorArt = vi.fn<NonNullable<InventionBuildProbe["priorArt"]>>(
      async () => ok([]),
    );
    const { context } = setup({ priorArt });
    await gather(context, { prior_art: true });
    expect(priorArt.mock.calls[0]?.[1]).toMatchObject({ registries: [] });
  });

  it("does both with a source", async () => {
    const describeSource = vi.fn(async () => ok([]));
    const { context } = setup({
      describeSource,
      priorArt: async () => ok([art]),
    });
    const result = await gather(context, {
      prior_art: true,
      source: "src/a.ts",
    });
    if (!result.ok) throw result.error;
    expect(result.value.prior_art).toEqual([art]);
    expect(result.value.gathered).toMatchObject({ records: 0 });
  });

  it("refuses when the probe lacks priorArt", async () => {
    const { context } = setup({});
    const result = await gather(context, { prior_art: true });
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisInputError);
    expect(
      !result.ok && (result.error as AnalysisInputError).userMessage,
    ).toContain("priorArt");
  });

  it("leaves prior_art out when it is not asked for", async () => {
    const describeSource = vi.fn(async () => ok([]));
    const priorArt = vi.fn(async () => ok([art]));
    const { context } = setup({ describeSource, priorArt });
    const result = await gather(context, { source: "src/a.ts" });
    expect(result.ok && result.value.prior_art).toBeUndefined();
    expect(priorArt).not.toHaveBeenCalled();
  });

  it("gathers from a header too, instead of answering with prior art alone", async () => {
    const priorArt = vi.fn(async () => ok([art]));
    const { context } = setup({ priorArt });
    const result = await gather(context, {
      prior_art: true,
      header: "/usr/include/linux/virtio_gpu.h",
    });
    expect(priorArt).toHaveBeenCalledTimes(1);
    expect(
      !result.ok && (result.error as AnalysisInputError).userMessage,
    ).toContain("readReference");
  });
});

describe("wantsOnlyPriorArt", () => {
  it("is true only when no input is named", () => {
    expect(wantsOnlyPriorArt({})).toBe(true);
    expect(wantsOnlyPriorArt({ target: "/t/app" })).toBe(false);
    expect(wantsOnlyPriorArt({ evidence_bundle: "/b.json" })).toBe(false);
    expect(wantsOnlyPriorArt({ source: "src" })).toBe(false);
  });

  it("takes a header for an input", () => {
    expect(wantsOnlyPriorArt({ header: "/usr/include/a.h" })).toBe(false);
  });
});
