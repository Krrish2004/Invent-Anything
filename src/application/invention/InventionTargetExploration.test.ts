import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { Evidence } from "../../domain/evidence.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { WorkspaceQueue } from "./InventionServiceSupport.js";
import { exploreTarget } from "./InventionTargetExploration.js";

type Analyzer = NonNullable<InventionBuildProbe["analyzeTarget"]>;

const record = (id: string, probes: readonly string[] = []) =>
  ({
    evidence_id: `ev_${id.repeat(64).slice(0, 64)}`,
    operation: "inspect_artifact",
    normalized_result: {
      unexplored_branches: probes.map((operation) => ({
        branch_id: `aib_${"1".repeat(64)}`,
        reason: "unknown-format",
        detail: "d",
        evidence_id: `ev_${"2".repeat(64)}`,
        next_probe: { operation, rationale: "r", authority: "artifact-bytes" },
      })),
    },
  }) as unknown as Evidence;

const contextWith = (analyze: Analyzer): InventionServiceContext => ({
  store: { read: async () => ok(null), write: async () => ok(null) },
  probe: { analyzeTarget: analyze } as unknown as InventionBuildProbe,
  queue: new WorkspaceQueue(),
});

const explore = (
  analyze: Analyzer,
  depth: number,
  operations?: readonly string[],
) =>
  exploreTarget(
    {
      context: contextWith(analyze),
      analyze,
      ...(operations === undefined ? {} : { operations }),
    },
    "/t.zip",
    depth,
  );

describe("exploreTarget", () => {
  it("inspects once and follows no probes at depth 0", async () => {
    const analyze = vi.fn<Analyzer>(async () =>
      ok({ records: [record("a", ["p1"])], failures: [] }),
    );
    const result = await explore(analyze, 0);
    expect(result.ok && result.value.records).toHaveLength(1);
    expect(analyze).toHaveBeenCalledTimes(1);
  });

  it("follows new probes level by level and keeps each record once", async () => {
    const analyze = vi.fn<Analyzer>(async (_t, _s, operations) =>
      operations === undefined
        ? ok({ records: [record("a", ["p1"])], failures: [] })
        : operations.includes("p1")
          ? ok({ records: [record("a"), record("b", ["p2"])], failures: [] })
          : ok({ records: [record("c")], failures: [] }),
    );
    const result = await explore(analyze, 2);
    if (!result.ok) throw result.error;
    expect(result.value.records.map((r) => r.evidence_id[3])).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(analyze.mock.calls.map((call) => call[2])).toEqual([
      undefined,
      ["p1"],
      ["p2"],
    ]);
  });

  it("stops at eight probes in all", async () => {
    const nine = Array.from({ length: 9 }, (_, i) => `p${i}`);
    const analyze = vi.fn<Analyzer>(async (_t, _s, operations) =>
      ok({
        records: operations === undefined ? [record("a", nine)] : [],
        failures: [],
      }),
    );
    await explore(analyze, 3);
    expect(analyze.mock.calls[1]?.[2]).toHaveLength(8);
    expect(analyze).toHaveBeenCalledTimes(2);
  });

  it("turns failed probes and a failed probe call into gap texts", async () => {
    const reported = vi.fn<Analyzer>(async (_t, _s, operations) =>
      operations === undefined
        ? ok({ records: [record("a", ["p1"])], failures: [] })
        : ok({ records: [], failures: [{ operation: "p1", reason: "boom" }] }),
    );
    const one = await explore(reported, 1);
    expect(one.ok && one.value.failures).toEqual(["probe p1 failed: boom"]);
    const broken = vi.fn<Analyzer>(async (_t, _s, operations) =>
      operations === undefined
        ? ok({ records: [record("a", ["p1", "p2"])], failures: [] })
        : err(new AnalysisInputError("gather", { userMessage: "down" })),
    );
    const two = await explore(broken, 1);
    expect(two.ok && two.value.failures).toEqual([
      "probe p1 failed: down",
      "probe p2 failed: down",
    ]);
  });

  it("passes a failed first inspection through", async () => {
    const failure = new AnalysisInputError("gather", { userMessage: "no" });
    const result = await explore(async () => err(failure), 2);
    expect(result.ok ? undefined : result.error).toBe(failure);
  });
});

describe("exploreTarget with named operations", () => {
  it("runs them with the first inspection and reports their failures", async () => {
    const analyze = vi.fn<Analyzer>(async () =>
      ok({
        records: [record("a"), record("b")],
        failures: [{ operation: "inspect_devicetree", reason: "no blob" }],
      }),
    );
    const named = ["inspect_elf_notes", "inspect_devicetree"];
    const result = await explore(analyze, 0, named);
    if (!result.ok) throw result.error;
    expect(analyze.mock.calls.map((call) => call[2])).toEqual([named]);
    expect(result.value.records).toHaveLength(2);
    expect(result.value.failures).toEqual([
      "probe inspect_devicetree failed: no blob",
    ]);
  });

  it("does not repeat them at depth and counts them among the eight", async () => {
    const nine = Array.from({ length: 9 }, (_, i) => `p${i}`);
    const analyze = vi.fn<Analyzer>(async (_t, _s, operations) =>
      ok({
        records: operations?.includes("named")
          ? [record("a", ["named", ...nine])]
          : [],
        failures: [],
      }),
    );
    await explore(analyze, 3, ["named", "named"]);
    expect(analyze.mock.calls.map((call) => call[2])).toEqual([
      ["named"],
      nine.slice(0, 7),
    ]);
  });
});
