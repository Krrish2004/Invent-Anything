import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { subtreeDigest } from "../../domain/invention/inventionMount.js";
import { inventionResultSchema } from "../../domain/invention/inventionResults.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import {
  inspectInventionLedger,
  type InspectInventionRequest,
} from "./InventionInspection.js";

const done = (): InventionLedger => {
  const fresh = startInvention("Lantern", "light the room");
  return {
    ...fresh,
    nodes: {
      "1": {
        node_id: "1",
        title: "t",
        goal: "g",
        knowledge: {
          what_it_is: "x",
          what_it_does: "y",
          sources: [{ basis: "observed", reference: "r" }],
        },
        decision: {
          kind: "buildable",
          interface: "i",
          approach: "a",
          test_plan: "t",
          estimated_loc: 5,
          depends_on: [],
        },
        build: {
          build_id: 1,
          passed: true,
          attempts: 1,
          files: [{ path: "a.ts", sha256: "a".repeat(64), loc: 5 }],
          test_files: [],
          loc: 5,
          test_command: ["true"],
          exit_code: 0,
          duration_ms: 1,
          upstream_build_ids: [],
        },
      },
    },
  };
};
const probe = { measure: vi.fn(), runTest: vi.fn() } as InventionBuildProbe;
const inspect = (
  view: "html" | "digest" | "bom" | "architecture",
  nodeId?: string,
) =>
  inspectInventionLedger(probe, done(), {
    workspace: "/w",
    view,
    limit: 20,
    verify_files: false,
    ...(nodeId !== undefined && { node_id: nodeId }),
  } as InspectInventionRequest);

describe("inspection document and digest views", () => {
  it("returns the architecture projection through the strict result schema", async () => {
    const result = await inspect("architecture");
    if (!result.ok) throw new Error("expected ok");
    const parsed = inventionResultSchema.parse(result.value);
    expect(parsed.architecture).toMatchObject({
      markdown: expect.stringContaining("Lantern"),
      ready: expect.any(Boolean),
      next: {
        action: expect.any(String),
        node_id: expect.any(String),
        reason: expect.any(String),
      },
    });
    expect(
      inventionResultSchema.safeParse({
        ...result.value,
        architecture: { ...result.value.architecture, unexpected: true },
      }).success,
    ).toBe(false);
  });

  it("html carries the invention name and no script", async () => {
    const result = await inspect("html");
    if (!result.ok) throw new Error("expected ok");
    expect(result.value.html).toContain("Lantern");
    expect(result.value.html).not.toContain("<script");
    expect(inventionResultSchema.safeParse(result.value).success).toBe(true);
  });

  it("digest equals subtreeDigest", async () => {
    const result = await inspect("digest", "1");
    const ledger = done();
    const expected = subtreeDigest(ledger, "1", inventionStatuses(ledger));
    expect(expected).not.toBeNull();
    expect(result.ok && result.value.subtree_digest).toBe(expected);
  });

  it("digest refuses without node_id", async () => {
    const result = await inspect("digest");
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisInputError);
    expect(
      !result.ok && (result.error as AnalysisInputError).issues?.[0]?.path,
    ).toEqual(["node_id"]);
  });

  it("returns the bill of materials of existing leaves", async () => {
    const base = done();
    const root = base.nodes["1"];
    if (root?.decision?.kind !== "buildable") throw new Error("fixture");
    const existing = {
      source: { kind: "package", ecosystem: "npm", name: "zod", version: "4" },
    };
    const ledger = {
      ...base,
      nodes: { "1": { ...root, decision: { ...root.decision, existing } } },
    } as InventionLedger;
    const result = await inspectInventionLedger(probe, ledger, {
      workspace: "/w",
      view: "bom",
      limit: 20,
      verify_files: false,
    } as InspectInventionRequest);
    if (!result.ok) throw new Error("inspect failed");
    expect(result.value.bill_of_materials).toEqual([
      { node_id: "1", source: existing.source, pinned: false, dependents: [] },
    ]);
    const plain = await inspect("bom");
    if (!plain.ok) throw new Error("inspect failed");
    expect(plain.value.bill_of_materials).toEqual([]);
  });
});
