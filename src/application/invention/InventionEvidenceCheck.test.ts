import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { EvidenceBundle } from "../../domain/evidenceBundle.js";
import { err, ok } from "../../domain/result.js";
import { checkKnowledgeEvidence } from "./InventionEvidenceCheck.js";
import type { InventionBundleReader } from "./InventionEvidenceCheck.js";

const known = `ev_${"a".repeat(64)}`;
const unknown = `ev_${"b".repeat(64)}`;
const bundleWith = (...ids: string[]) =>
  ({
    records: ids.map((evidence_id) => ({ evidence_id })),
  }) as unknown as EvidenceBundle;
const reader = (bundle: EvidenceBundle) =>
  vi.fn<InventionBundleReader>(async () => ok(bundle));
const observed = (evidence_id?: string) => ({
  basis: "observed" as const,
  reference: "binary_overview of app",
  ...(evidence_id === undefined ? {} : { evidence_id }),
});
const issuePath = (result: { ok: boolean; error?: unknown }) =>
  result.error instanceof AnalysisInputError
    ? result.error.issues[0]?.path
    : undefined;

describe("checkKnowledgeEvidence", () => {
  it("accepts sources without evidence ids and never reads a bundle", async () => {
    const read = reader(bundleWith());
    expect(
      await checkKnowledgeEvidence({ sources: [observed()] }, read),
    ).toEqual(ok(null));
    expect(read).not.toHaveBeenCalled();
  });

  it("requires a bundle when a source cites evidence", async () => {
    const result = await checkKnowledgeEvidence(
      { sources: [observed(known)] },
      reader(bundleWith(known)),
    );
    expect(issuePath(result)).toEqual(["evidence_bundle"]);
  });

  it("accepts evidence present in the bundle", async () => {
    const read = reader(bundleWith(known));
    const result = await checkKnowledgeEvidence(
      { sources: [observed(known)], evidence_bundle: "/b.json" },
      read,
    );
    expect(result).toEqual(ok(null));
    expect(read).toHaveBeenCalledWith(
      "/b.json",
      undefined,
      undefined,
      "record_invention_knowledge",
    );
  });

  it("refuses evidence missing from the bundle and points at the source", async () => {
    const result = await checkKnowledgeEvidence(
      {
        sources: [observed(known), observed(unknown)],
        evidence_bundle: "/b.json",
      },
      reader(bundleWith(known)),
    );
    expect(issuePath(result)).toEqual(["sources", 1, "evidence_id"]);
    expect(
      result.ok ? "" : (result.error as AnalysisInputError).userMessage,
    ).toContain(unknown);
  });

  it("passes a bundle read failure through", async () => {
    const failure = new AnalysisInputError("read", { userMessage: "bad" });
    const read = vi.fn<InventionBundleReader>(async () =>
      err(failure as never),
    );
    const result = await checkKnowledgeEvidence(
      { sources: [observed(known)], evidence_bundle: "/b.json" },
      read,
    );
    expect(result).toEqual(err(failure));
  });
});
