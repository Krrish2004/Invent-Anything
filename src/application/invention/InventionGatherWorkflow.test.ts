import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { Evidence } from "../../domain/evidence.js";
import type { EvidenceBundle } from "../../domain/evidenceBundle.js";
import { gatherInventionKnowledgeInputSchema } from "../../domain/invention/inventionAgentRequests.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import type { InventionPriorArt } from "../../domain/invention/inventionMaintenanceResults.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionBundleReader } from "./InventionEvidenceCheck.js";
import { gatherInWorkspace } from "./InventionGatherWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const WS = "/work/space";
const evidenceId = `ev_${"a".repeat(64)}`;
const record = {
  evidence_id: evidenceId,
  operation: "list_strings",
  predicate_type: "strings-listed",
  confidence: "observed",
  limitations: ["no symbols"],
  subject: { format: "elf" },
  normalized_result: {},
};
/** The same record with a payload that states one fact. */
const counted = { ...record, normalized_result: { count: 3 } };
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
const bundleOf = (...records: unknown[]) =>
  ({ records }) as unknown as EvidenceBundle;
const request = (over: Record<string, unknown> = {}) => ({
  workspace: WS,
  node_id: "1",
  apply: false,
  ...over,
});
const setup = (
  probe: Partial<InventionBuildProbe> = {},
  ledger: InventionLedger = startInvention("Thing", "goal"),
) => {
  const write = vi.fn(async (_ws: string, _next: InventionLedger) => ok(null));
  const store: InventionLedgerStore = {
    read: async () => ok(ledger),
    write,
  };
  const context: InventionServiceContext = {
    store,
    probe: probe as InventionBuildProbe,
    queue: new WorkspaceQueue(),
  };
  return { context, write };
};
const readerOf = (bundle: EvidenceBundle) =>
  vi.fn<InventionBundleReader>(async () => ok(bundle));
const gather = (
  context: InventionServiceContext,
  over: Record<string, unknown>,
  read: InventionBundleReader,
) =>
  gatherInWorkspace(
    context,
    gatherInventionKnowledgeInputSchema.parse(request(over)),
    undefined,
    read,
  );

describe("gatherInWorkspace", () => {
  it("drafts from an existing bundle without writing", async () => {
    const { context, write } = setup();
    const read = readerOf(bundleOf(record));
    const result = await gather(context, { evidence_bundle: "/b.json" }, read);
    if (!result.ok) throw result.error;
    expect(result.value.gathered).toMatchObject({
      bundle: "/b.json",
      records: 1,
    });
    expect(result.value.gathered?.draft.sources[0]?.evidence_id).toBe(
      evidenceId,
    );
    expect(result.value.gathered?.gaps).toContain("no symbols");
    expect(write).not.toHaveBeenCalled();
  });

  it("analyzes a target and seals its evidence into .ia/evidence", async () => {
    const analyzeTarget = vi.fn(async () =>
      ok({ records: [record as unknown as Evidence], failures: [] }),
    );
    const writeEvidenceBundle = vi.fn(async () => ok(null));
    const { context } = setup({ analyzeTarget, writeEvidenceBundle });
    const read = readerOf(bundleOf(record));
    const result = await gather(context, { target: "/t/app" }, read);
    const path = join(WS, ".ia", "evidence", "1.json");
    expect(result.ok && result.value.gathered?.bundle).toBe(path);
    expect(writeEvidenceBundle).toHaveBeenCalledWith(
      path,
      [record],
      "gather_invention_knowledge",
    );
    expect(read.mock.calls[0]?.[0]).toBe(path);
  });

  it("names the missing probe methods", async () => {
    const { context } = setup({
      analyzeTarget: async () => ok({ records: [], failures: [] }),
    });
    const result = await gather(
      context,
      { target: "/t" },
      readerOf(bundleOf()),
    );
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisInputError);
    expect(
      !result.ok && (result.error as AnalysisInputError).userMessage,
    ).toContain("writeEvidenceBundle");
  });

  it("refuses an unknown node", async () => {
    const { context } = setup();
    const read = readerOf(bundleOf(record));
    const result = await gather(
      context,
      { node_id: "1.2", evidence_bundle: "/b.json" },
      read,
    );
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisInputError);
    expect(
      !result.ok && (result.error as AnalysisInputError).issues[0],
    ).toMatchObject({
      observed: { rule: "unknown_node", node_id: "1.2" },
    });
    expect(read).not.toHaveBeenCalled();
  });

  it("refuses apply on an empty bundle", async () => {
    const { context, write } = setup();
    const result = await gather(
      context,
      { evidence_bundle: "/b.json", apply: true },
      readerOf(bundleOf()),
    );
    const issue = !result.ok && (result.error as AnalysisInputError).issues[0];
    expect(issue && issue.path).toEqual(["apply"]);
    expect(write).not.toHaveBeenCalled();
  });

  it("records the draft as knowledge with apply", async () => {
    const { context, write } = setup();
    const read = readerOf(bundleOf(counted));
    const result = await gather(
      context,
      { evidence_bundle: "/b.json", apply: true },
      read,
    );
    if (!result.ok) throw result.error;
    expect(result.value.gathered?.records).toBe(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(
      write.mock.calls[0]?.[1].nodes["1"]?.knowledge?.sources,
    ).toHaveLength(1);
    expect(
      write.mock.calls[0]?.[1].nodes["1"]?.knowledge?.how_it_works,
    ).toContain("count: 3");
    expect(read).toHaveBeenCalledWith(
      "/b.json",
      undefined,
      undefined,
      "record_invention_knowledge",
    );
  });

  it("passes an analysis failure through", async () => {
    const failure = new AnalysisInputError("a", { userMessage: "bad" });
    const { context } = setup({
      analyzeTarget: async () => err(failure as never),
      writeEvidenceBundle: async () => ok(null),
    });
    expect(
      await gather(context, { target: "/t" }, readerOf(bundleOf())),
    ).toEqual(err(failure));
  });
});

describe("with source", () => {
  const base = startInvention("Thing", "goal");
  const root = base.nodes["1"] as InventionNode;
  const owner = {
    ...root,
    node_id: "1.1",
    title: "Parser",
    build: {
      build_id: 1,
      passed: true,
      attempts: 1,
      files: [{ path: "src/parse.ts", sha256: "a".repeat(64), loc: 1 }],
      test_files: [],
      loc: 1,
      test_command: ["t"],
      exit_code: 0,
      duration_ms: 1,
      upstream_build_ids: [],
    },
  } as InventionNode;
  const tree: InventionLedger = {
    ...base,
    nodes: { "1": root, "1.1": owner },
  };
  const description = {
    path: "src/main.ts",
    doc: "Runs the thing.",
    exports: [{ signature: "run(): void", doc: "Run it." }],
    imports: ["src/parse.ts", "src/main.ts"],
  };
  const describeSource = vi.fn(async () => ok([description]));

  it("drafts with upstream titles and no bundle", async () => {
    const { context, write } = setup({ describeSource }, tree);
    const result = await gather(
      context,
      { source: "src" },
      readerOf(bundleOf()),
    );
    if (!result.ok) throw result.error;
    expect(describeSource).toHaveBeenCalledWith(
      WS,
      ["src"],
      "gather_invention_knowledge",
    );
    expect(result.value.gathered?.bundle).toBeUndefined();
    expect(result.value.gathered?.records).toBe(1);
    expect(result.value.gathered?.draft.how_it_works).toContain("1.1 Parser");
    expect(write).not.toHaveBeenCalled();
  });

  it("records observed file sources with apply", async () => {
    const { context, write } = setup({ describeSource }, tree);
    const result = await gather(
      context,
      { source: "src", apply: true },
      readerOf(bundleOf()),
    );
    if (!result.ok) throw result.error;
    expect(write).toHaveBeenCalledTimes(1);
    const written = write.mock.calls[0]?.[1] as InventionLedger;
    expect(written.nodes["1"]?.knowledge?.sources).toEqual([
      { basis: "observed", reference: "src/main.ts" },
    ]);
  });

  it("refuses without describeSource and apply on no files", async () => {
    const none = await gather(
      setup({}, tree).context,
      { source: "src" },
      readerOf(bundleOf()),
    );
    expect(!none.ok && none.error).toBeInstanceOf(AnalysisInputError);
    const empty = await gather(
      setup({ describeSource: async () => ok([]) }, tree).context,
      { source: "src", apply: true },
      readerOf(bundleOf()),
    );
    const issue = !empty.ok && (empty.error as AnalysisInputError).issues[0];
    expect(issue && issue.path).toEqual(["apply"]);
  });
});

describe("with depth", () => {
  const inspection = (...ops: string[]) => ({
    evidence_id: `ev_${"b".repeat(64)}`,
    operation: "inspect_artifact",
    limitations: [],
    normalized_result: {
      unexplored_branches: ops.map((operation) => ({
        branch_id: `aib_${"1".repeat(64)}`,
        reason: "unknown-format",
        detail: "d",
        evidence_id: `ev_${"2".repeat(64)}`,
        next_probe: {
          operation,
          rationale: "r",
          authority: "artifact-bytes",
        },
      })),
    },
  });
  const probeRecord = (op: string) => ({
    ...record,
    evidence_id: `ev_${op.charCodeAt(0).toString(16).repeat(32)}`,
    operation: op,
  });
  const run = async (depth: number, ops: string[], failing: string[] = []) => {
    const analyzeTarget = vi.fn(
      async (
        _t: string,
        _s?: AbortSignal,
        operations: readonly string[] = [],
      ) =>
        ok({
          records: [
            inspection(...ops) as unknown as Evidence,
            ...operations
              .filter((op) => !failing.includes(op))
              .map((op) => probeRecord(op) as unknown as Evidence),
          ],
          failures: operations
            .filter((op) => failing.includes(op))
            .map((operation) => ({ operation, reason: "boom" })),
        }),
    );
    const writeEvidenceBundle = vi.fn(async () => ok(null));
    const { context } = setup({ analyzeTarget, writeEvidenceBundle });
    const result = await gather(
      context,
      { target: "/t", depth },
      readerOf(bundleOf(record)),
    );
    return { result, analyzeTarget, writeEvidenceBundle };
  };

  it("does not probe at depth 0", async () => {
    const { analyzeTarget } = await run(0, ["a"]);
    expect(analyzeTarget).toHaveBeenCalledTimes(1);
  });

  it("runs the next probes once and seals every record together", async () => {
    const { result, analyzeTarget, writeEvidenceBundle } = await run(2, [
      "a",
      "b",
    ]);
    expect(analyzeTarget.mock.calls[1]?.[2]).toEqual(["a", "b"]);
    expect(analyzeTarget).toHaveBeenCalledTimes(2);
    const sealed = (writeEvidenceBundle.mock.calls as unknown[][])[0]?.[1];
    expect(sealed).toHaveLength(3);
    expect(result.ok).toBe(true);
  });

  it("limits probes to eight", async () => {
    const ops = "abcdefghij".split("");
    const { analyzeTarget } = await run(3, ops);
    expect(analyzeTarget.mock.calls[1]?.[2]).toEqual(ops.slice(0, 8));
  });

  it("adds a gap for a failed probe", async () => {
    const { result } = await run(1, ["a", "b"], ["b"]);
    if (!result.ok) throw result.error;
    expect(result.value.gathered?.gaps).toContain("probe b failed: boom");
  });
});

describe("with evidence_ids and operations", () => {
  it("drafts from the records that evidence_ids picks", async () => {
    const other = { ...counted, evidence_id: `ev_${"b".repeat(64)}` };
    const result = await gather(
      setup().context,
      { evidence_bundle: "/b.json", evidence_ids: [other.evidence_id] },
      readerOf(bundleOf(record, other)),
    );
    if (!result.ok) throw result.error;
    expect(result.value.gathered?.records).toBe(1);
    expect(result.value.gathered?.draft.sources[0]?.evidence_id).toBe(
      other.evidence_id,
    );
  });

  it("runs the named operations with the first analysis", async () => {
    const analyzeTarget = vi.fn(
      async (
        _target: string,
        _signal?: AbortSignal,
        _operations?: readonly string[],
      ) => ok({ records: [record as unknown as Evidence], failures: [] }),
    );
    const writeEvidenceBundle = vi.fn(async () => ok(null));
    const { context } = setup({ analyzeTarget, writeEvidenceBundle });
    const result = await gather(
      context,
      { target: "/t/board.dtb", operations: ["inspect_devicetree"] },
      readerOf(bundleOf(record)),
    );
    expect(result.ok).toBe(true);
    expect(analyzeTarget.mock.calls[0]?.[2]).toEqual(["inspect_devicetree"]);
  });
});

describe("with header", () => {
  const header = "/usr/include/linux/virtio_gpu.h";
  const text = "#define VIRTIO_GPU_F_EDID 1\n";
  const readReference = vi.fn(async (path: string, _operation: string) =>
    ok({ path, sha256: "c".repeat(64), bytes: text.length, text }),
  );
  const reading = (extra: Partial<InventionBuildProbe> = {}) => ({
    readReference,
    ...extra,
  });

  it("refuses a probe that cannot read the header", async () => {
    const describeSource = vi.fn(async () => ok([]));
    const { context, write } = setup({ describeSource });
    const read = readerOf(bundleOf(counted));
    const result = await gather(context, { header }, read);
    const refusal = !result.ok && (result.error as AnalysisInputError);
    expect(refusal && refusal.userMessage).toContain("readReference");
    expect(refusal && refusal.issues[0]?.path).toEqual(["header"]);
    expect(describeSource).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("drafts from the header and reads no bundle", async () => {
    const { context, write } = setup(reading());
    const read = readerOf(bundleOf(counted));
    const result = await gather(context, { header }, read);
    if (!result.ok) throw result.error;
    expect(readReference).toHaveBeenCalledWith(
      header,
      "gather_invention_knowledge",
    );
    expect(result.value.gathered?.bundle).toBeUndefined();
    expect(result.value.gathered?.draft.what_it_does).toContain(
      "VIRTIO_GPU_F_EDID",
    );
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("carries names to the header draft", async () => {
    const { context } = setup(reading());
    const result = await gather(
      context,
      { header, names: ["NOPE_*"] },
      readerOf(bundleOf()),
    );
    if (!result.ok) throw result.error;
    expect(result.value.gathered?.gaps).toContain(
      "names: nothing in the header matches NOPE_*",
    );
    expect(result.value.gathered?.records).toBe(0);
  });

  it("returns the draft together with the prior art, not prior art alone", async () => {
    const priorArt = vi.fn(async () => ok([art]));
    const { context } = setup(reading({ priorArt }));
    const result = await gather(
      context,
      { header, prior_art: true },
      readerOf(bundleOf()),
    );
    if (!result.ok) throw result.error;
    expect(result.value.prior_art).toEqual([art]);
    expect(result.value.gathered).toBeDefined();
    expect(result.value.gathered?.bundle).toBeUndefined();
  });
});
