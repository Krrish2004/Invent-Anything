import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionCatalogEntry } from "../../domain/invention/inventionCatalog.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { ok } from "../../domain/result.js";
import { checkReuse } from "./InventionBuildReuse.js";
import type { ReadCatalog } from "./InventionBuildReuse.js";

const SHA = "a".repeat(64);
const ENTRY_ID = "e".repeat(64);
const knowledge = {
  what_it_is: "x",
  what_it_does: "y",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const decision = {
  kind: "buildable" as const,
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 5,
  depends_on: [],
};
const ledgerOf = (
  reuses?: { catalog: string; entry_id: string },
  kind: "buildable" | "split" = "buildable",
): InventionLedger =>
  ({
    format: "rea.invention-ledger",
    version: 1,
    name: "n",
    revision: 1,
    nodes: {
      "1": {
        node_id: "1",
        title: "t",
        goal: "g",
        knowledge,
        decision:
          kind === "buildable"
            ? { ...decision, ...(reuses !== undefined && { reuses }) }
            : { kind: "split", glue: "g" },
        build: null,
      },
    },
  }) as unknown as InventionLedger;
const entry: InventionCatalogEntry = {
  entry_id: ENTRY_ID,
  invention: "n",
  node_id: "1",
  title: "t",
  goal: "g",
  interface: "i",
  files: [{ path: "a.ts", sha256: SHA, loc: 5 }],
  test_command: ["t"],
  workspace: "/w",
  published_at: "2026-01-01T00:00:00Z" as InventionCatalogEntry["published_at"],
};
const files = [{ path: "a.ts", sha256: SHA, loc: 5 }];
const reuses = { catalog: "/c.json", entry_id: ENTRY_ID };
const message = (result: { ok: boolean; error?: unknown }) =>
  result.error instanceof AnalysisInputError ? result.error.userMessage : "";

describe("checkReuse", () => {
  it("returns undefined without reading the catalog when the node reuses nothing", async () => {
    const read = vi.fn(async () => ok([entry]));
    expect(await checkReuse(read, ledgerOf(), "1", files)).toEqual(
      ok(undefined),
    );
    expect(read).not.toHaveBeenCalled();
  });
  it("returns undefined for a node that is not buildable", async () => {
    const read = vi.fn(async () => ok([entry]));
    expect(
      await checkReuse(read, ledgerOf(reuses, "split"), "1", files),
    ).toEqual(ok(undefined));
    expect(read).not.toHaveBeenCalled();
  });
  it("returns undefined for an unknown node", async () => {
    const read = vi.fn(async () => ok([entry]));
    expect(await checkReuse(read, ledgerOf(reuses), "9", files)).toEqual(
      ok(undefined),
    );
    expect(read).not.toHaveBeenCalled();
  });
  it("refuses a reusing node when no catalog reader is given", async () => {
    const result = await checkReuse(undefined, ledgerOf(reuses), "1", files);
    expect(result.ok).toBe(false);
    expect(message(result)).toBe("This IA keeps no catalog to reuse from.");
  });
  it("does not need a catalog reader when nothing is reused", async () => {
    expect(await checkReuse(undefined, ledgerOf(), "1", files)).toEqual(
      ok(undefined),
    );
  });
  it("reads the named catalog and reports a missing entry as drift", async () => {
    const read = vi.fn<ReadCatalog>(async () => ok([]));
    const result = await checkReuse(read, ledgerOf(reuses), "1", files);
    expect(read).toHaveBeenCalledWith("/c.json", "submit_invention_build");
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).toContain("catalog_drift");
  });
  it("returns the entry id when the entry matches the files", async () => {
    const other = { ...entry, entry_id: "f".repeat(64) };
    const read: ReadCatalog = async () => ok([other, entry]);
    expect(await checkReuse(read, ledgerOf(reuses), "1", files)).toEqual(
      ok(ENTRY_ID),
    );
  });
  it("reports drift when the files lack an entry digest", async () => {
    const read: ReadCatalog = async () => ok([entry]);
    const result = await checkReuse(read, ledgerOf(reuses), "1", [
      { path: "a.ts", sha256: "b".repeat(64), loc: 5 },
    ]);
    expect(result.ok).toBe(false);
  });
});
