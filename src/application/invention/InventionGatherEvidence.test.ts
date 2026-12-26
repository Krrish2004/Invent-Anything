import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { Evidence } from "../../domain/evidence.js";
import type { EvidenceBundle } from "../../domain/evidenceBundle.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionBundleReader } from "./InventionEvidenceCheck.js";
import { gatherFromEvidence } from "./InventionGatherEvidence.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const WS = "/work/space";
const BUNDLE = "/b.json";
const idOf = (letter: string) => `ev_${letter.repeat(64)}`;
/** A record whose payload states the given facts; with none it states nothing. */
const record = (letter: string, facts: Record<string, number> = {}) => ({
  evidence_id: idOf(letter),
  operation: "list_strings",
  predicate_type: "strings-listed",
  confidence: "observed",
  limitations: [],
  subject: { format: "elf" },
  normalized_result: facts,
});
const bundleOf = (...records: unknown[]) =>
  ({ records }) as unknown as EvidenceBundle;
const readerOf = (bundle: EvidenceBundle) =>
  vi.fn<InventionBundleReader>(async () => ok(bundle));
const setup = (probe: Partial<InventionBuildProbe> = {}) => {
  const ledger = startInvention("Thing", "goal");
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
  return { context, ledger, write };
};
const gather = (
  made: ReturnType<typeof setup>,
  over: Record<string, unknown>,
  readBundle: InventionBundleReader,
) =>
  gatherFromEvidence(
    {
      context: made.context,
      ledger: made.ledger,
      title: "Thing",
      signal: undefined,
      readBundle,
    },
    { workspace: WS, node_id: "1", apply: false, ...over } as never,
  );
/** The refusal of a gather; a gather that succeeds fails the test. */
const refusalOf = (result: { ok: boolean; error?: unknown }) => {
  if (result.ok || !(result.error instanceof AnalysisInputError))
    throw new Error("expected the gather to be refused");
  return result.error;
};

describe("gatherFromEvidence with evidence_ids", () => {
  /** A bundle as a whole session exports it: three records with a fact each and one without. */
  const session = () =>
    readerOf(
      bundleOf(
        record("a", { one: 1 }),
        record("b", { two: 2 }),
        record("c", { three: 3 }),
        record("d"),
      ),
    );

  it("keeps only the chosen records, in list order, and cites only them", async () => {
    const result = await gather(
      setup(),
      { evidence_bundle: BUNDLE, evidence_ids: [idOf("c"), idOf("a")] },
      session(),
    );
    if (!result.ok) throw result.error;
    const gathered = result.value.gathered;
    expect(gathered).toMatchObject({ bundle: BUNDLE, records: 2 });
    const cited = gathered?.draft.sources.map((source) => source.evidence_id);
    expect(cited).toEqual([idOf("c"), idOf("a")]);
    const works = gathered?.draft.how_it_works ?? "";
    expect(works).toContain("three: 3");
    expect(works).toContain("one: 1");
    expect(works).not.toContain("two: 2");
    expect(works.indexOf("three: 3")).toBeLessThan(works.indexOf("one: 1"));
  });

  it("keeps a record once when its id is listed twice", async () => {
    const result = await gather(
      setup(),
      { evidence_bundle: BUNDLE, evidence_ids: [idOf("b"), idOf("b")] },
      session(),
    );
    if (!result.ok) throw result.error;
    expect(result.value.gathered?.records).toBe(1);
    expect(result.value.gathered?.draft.sources).toHaveLength(1);
  });

  it("refuses an id the bundle lacks, at its place in the list", async () => {
    const made = setup();
    const result = await gather(
      made,
      {
        evidence_bundle: BUNDLE,
        evidence_ids: [idOf("a"), idOf("e")],
        apply: true,
      },
      session(),
    );
    const refusal = refusalOf(result);
    expect(refusal.issues[0]?.path).toEqual(["evidence_ids", 1]);
    expect(refusal.userMessage).toContain(idOf("e"));
    expect(refusal.userMessage).toContain(BUNDLE);
    expect(made.write).not.toHaveBeenCalled();
  });

  it("judges an apply by the chosen records alone", async () => {
    const made = setup();
    const result = await gather(
      made,
      { evidence_bundle: BUNDLE, evidence_ids: [idOf("d")], apply: true },
      session(),
    );
    const refusal = refusalOf(result);
    expect(refusal.issues[0]?.path).toEqual(["apply"]);
    expect(refusal.userMessage).toContain("evidence_ids");
    expect(refusal.userMessage).toContain(BUNDLE);
    expect(made.write).not.toHaveBeenCalled();
  });

  it("records only the chosen sources, in list order, with apply", async () => {
    const made = setup();
    const result = await gather(
      made,
      {
        evidence_bundle: BUNDLE,
        evidence_ids: [idOf("c"), idOf("a")],
        apply: true,
      },
      session(),
    );
    if (!result.ok) throw result.error;
    expect(result.value.gathered?.records).toBe(2);
    expect(made.write).toHaveBeenCalledTimes(1);
    const knowledge = made.write.mock.calls[0]?.[1].nodes["1"]?.knowledge;
    const cited = knowledge?.sources.map((source) => source.evidence_id);
    expect(cited).toEqual([idOf("c"), idOf("a")]);
  });
});

describe("gatherFromEvidence with operations", () => {
  const branch = (operation: string) => ({
    branch_id: `aib_${"1".repeat(64)}`,
    reason: "unknown-format",
    detail: "d",
    evidence_id: idOf("2"),
    next_probe: { operation, rationale: "r", authority: "artifact-bytes" },
  });
  /** An inspection that suggests one of REA's file inspectors and one other probe. */
  const inspection = {
    evidence_id: idOf("f"),
    operation: "inspect_artifact",
    limitations: [],
    normalized_result: {
      unexplored_branches: [
        branch("inspect_kernel_module"),
        branch("list_strings"),
      ],
    },
  } as unknown as Evidence;
  const run = async (over: Record<string, unknown>) => {
    const analyzeTarget = vi.fn(
      async (
        _target: string,
        _signal?: AbortSignal,
        _operations?: readonly string[],
      ) => ok({ records: [inspection], failures: [] }),
    );
    const writeEvidenceBundle = vi.fn(async () => ok(null));
    const result = await gather(
      setup({ analyzeTarget, writeEvidenceBundle }),
      { target: "/t/driver.ko", ...over },
      readerOf(bundleOf(record("a"))),
    );
    return { result, asked: analyzeTarget.mock.calls.map((call) => call[2]) };
  };

  it("runs them with the first analysis of the target", async () => {
    const { result, asked } = await run({
      operations: ["inspect_kernel_module", "inspect_elf_notes"],
    });
    expect(result.ok).toBe(true);
    expect(asked).toEqual([["inspect_kernel_module", "inspect_elf_notes"]]);
  });

  it("does not repeat them when depth follows the next probes", async () => {
    const { asked } = await run({
      operations: ["inspect_kernel_module"],
      depth: 1,
    });
    expect(asked).toEqual([["inspect_kernel_module"], ["list_strings"]]);
  });

  it("names none in the first analysis without them", async () => {
    const { asked } = await run({ depth: 1 });
    expect(asked).toEqual([
      undefined,
      ["inspect_kernel_module", "list_strings"],
    ]);
  });
});

describe("gatherFromEvidence with apply", () => {
  it("refuses records that state nothing and writes nothing", async () => {
    const made = setup();
    const read = readerOf(bundleOf(record("a"), record("b")));
    const result = await gather(
      made,
      { evidence_bundle: BUNDLE, apply: true },
      read,
    );
    const refusal = refusalOf(result);
    expect(refusal.issues[0]?.path).toEqual(["apply"]);
    expect(refusal.userMessage).toContain("state nothing");
    expect(refusal.userMessage).toContain("record_invention_knowledge");
    expect(refusal.userMessage).toContain(BUNDLE);
    expect(refusal.userMessage).not.toContain("evidence_ids");
    expect(made.write).not.toHaveBeenCalled();
  });

  it("returns the draft and its gaps for the same request without apply", async () => {
    const made = setup();
    const read = readerOf(bundleOf(record("a"), record("b")));
    const result = await gather(made, { evidence_bundle: BUNDLE }, read);
    if (!result.ok) throw result.error;
    expect(result.value.gathered?.records).toBe(2);
    expect(result.value.gathered?.draft.sources).toHaveLength(2);
    expect(result.value.gathered?.gaps).toContain(
      "list_strings (strings-listed): no facts drafted from this record",
    );
    expect(result.value.gathered?.gaps).toContain("what it does");
    expect(made.write).not.toHaveBeenCalled();
  });

  it("records when one record states a fact", async () => {
    const made = setup();
    const read = readerOf(bundleOf(record("a"), record("b", { count: 3 })));
    const result = await gather(
      made,
      { evidence_bundle: BUNDLE, apply: true },
      read,
    );
    if (!result.ok) throw result.error;
    expect(result.value.gathered?.records).toBe(2);
    expect(made.write).toHaveBeenCalledTimes(1);
    const knowledge = made.write.mock.calls[0]?.[1].nodes["1"]?.knowledge;
    expect(knowledge?.how_it_works).toContain("count: 3");
    expect(knowledge?.sources).toHaveLength(2);
    // Only one answer is stated: the other is recorded as its placeholder sentence.
    expect(knowledge?.what_it_does).toBe(
      "No evidence describes what it does yet.",
    );
  });
});
