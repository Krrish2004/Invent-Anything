import { describe, expect, it } from "vitest";
import { replayInventionEvents } from "../../domain/invention/inventionEvents.js";
import {
  INVENTION_MAX_DEPTH,
  INVENTION_MAX_NODES,
  inventionLedgerSchema,
  type InventionLedger,
} from "../../domain/invention/inventionLedger.js";
import {
  SYNTHETIC_WORKSPACE as WS,
  syntheticWorkspace,
  type SyntheticOptions,
} from "../../../tests/fixtures/invention/syntheticWorkspace.js";
import { adoptInWorkspace } from "./InventionAdoptWorkflow.js";

type Synthetic = ReturnType<typeof syntheticWorkspace>;

const request = (w: Synthetic, over: Record<string, unknown>) =>
  ({
    workspace: WS,
    files: w.files,
    require_red: false,
    concurrency: 2,
    ...over,
  }) as never;

/** Wrap the store so every ledger written is checked against the schema. */
const validating = (w: Synthetic): string[] => {
  const invalid: string[] = [];
  const write = w.store.write;
  (w.store as { write: typeof write }).write = async (ws, ledger, op) => {
    const parsed = inventionLedgerSchema.safeParse(ledger);
    if (!parsed.success) invalid.push(parsed.error.message.slice(0, 300));
    return write(ws, ledger, op);
  };
  return invalid;
};

const depth = (id: string): number => id.split(".").length - 1;

/** Each source file mapped to the buildable leaves that decide it. */
const decisionFiles = (ledger: InventionLedger): Map<string, string[]> => {
  const out = new Map<string, string[]>();
  for (const [id, node] of Object.entries(ledger.nodes)) {
    const d = node.decision;
    if (d?.kind === "buildable" && d.existing === undefined)
      for (const f of d.files ?? []) out.set(f, [...(out.get(f) ?? []), id]);
  }
  return out;
};

/** True when a tested file imports one of these files, directly or through one more importer. */
const testedImporterWithin2Hops = (w: Synthetic, files: readonly string[]) => {
  const seen = new Set(files);
  let frontier = new Set(files);
  for (let hop = 0; hop < 2; hop += 1) {
    const importers = [...w.deps]
      .filter(([f, deps]) => !seen.has(f) && deps.some((d) => frontier.has(d)))
      .map(([f]) => f);
    if (importers.some((f) => !w.untested.includes(f))) return true;
    for (const f of importers) seen.add(f);
    frontier = new Set(importers);
  }
  return false;
};

/** Leaves the preview must refuse: an oversized file, or no tested file and no tested importer within two hops. */
const expectedRefusals = (
  w: Synthetic,
  proposal: readonly { node_id: string; files?: readonly string[] }[],
): string[] => {
  const ids = new Set<string>();
  for (const node of proposal) {
    const files = node.files ?? [];
    const untested =
      files.length > 0 &&
      files.every((f) => w.untested.includes(f)) &&
      !testedImporterWithin2Hops(w, files);
    if (untested || files.some((f) => w.oversized.includes(f)))
      ids.add(node.node_id);
  }
  return [...ids].sort();
};

const checkPreview = async (w: Synthetic): Promise<void> => {
  const preview = await adoptInWorkspace(
    w.context,
    request(w, { apply: false }),
  );
  if (!preview.ok) throw preview.error;
  const refused = (preview.value.would_refuse ?? []).map((r) => r.node_id);
  expect([...new Set(refused)].sort()).toEqual(
    expectedRefusals(w, preview.value.proposal ?? []),
  );
  expect(w.ledgers.size).toBe(0);
};

const checkStructure = (w: Synthetic, ledger: InventionLedger): void => {
  const ids = Object.keys(ledger.nodes);
  expect(ids.length).toBeLessThanOrEqual(INVENTION_MAX_NODES);
  expect(Math.max(...ids.map(depth))).toBeLessThanOrEqual(INVENTION_MAX_DEPTH);
  const placed = decisionFiles(ledger);
  for (const file of w.files) {
    const where = placed.get(file) ?? [];
    if (w.oversized.includes(file)) expect(where).toEqual([]);
    else expect(where, file).toHaveLength(1);
  }
  const root = placed.get(w.root)?.[0];
  if (root !== undefined) {
    const d = ledger.nodes[root]?.decision;
    if (d?.kind === "buildable")
      expect(d.depends_on.length).toBeLessThanOrEqual(64);
  }
};

const checkExternals = (
  w: Synthetic,
  ledger: InventionLedger,
  built: boolean,
) => {
  const leaves = Object.entries(ledger.nodes).filter(
    ([id, n]) =>
      id.startsWith("1.1") &&
      n.decision?.kind === "buildable" &&
      n.decision.existing !== undefined,
  );
  const names = leaves.map(([, n]) =>
    n.decision?.kind === "buildable" &&
    n.decision.existing?.source.kind === "package"
      ? n.decision.existing.source.name
      : "",
  );
  expect([...names].sort()).toEqual([...w.packages].sort());
  if (built) for (const [, n] of leaves) expect(n.build?.pin).toBeDefined();
};

const checkNotes = (
  w: Synthetic,
  limitations: readonly string[] | undefined,
) => {
  const text = (limitations ?? []).join("\n");
  for (const file of w.oversized) expect(text, file).toContain(file);
};

const runScale = async (
  seed: number,
  count: number,
  options: SyntheticOptions = {},
) => {
  const w = syntheticWorkspace(seed, count, options);
  const invalid = validating(w);
  await checkPreview(w);
  const result = await adoptInWorkspace(
    w.context,
    request(w, { apply: true, build: true }),
  );
  if (!result.ok) throw result.error;
  const ledger = w.ledgers.get(WS) as InventionLedger;
  expect(invalid).toEqual([]);
  checkStructure(w, ledger);
  checkExternals(w, ledger, w.oversized.length === 0);
  const replayed = replayInventionEvents(w.events);
  if (!replayed.ok) throw new Error(replayed.error);
  expect(replayed.value).toEqual(ledger);
  return { w, result: result.value };
};

describe("synthetic scale adopt", () => {
  it.each([
    [1, 50],
    [2, 200],
    [3, 200],
    [4, 512],
  ])(
    "seed %i, %i files",
    async (seed, count) => {
      const { w, result } = await runScale(seed, count);
      checkNotes(w, result.limitations);
      if (w.oversized.length === 0 && w.untested.length === 0)
        expect(result.phase).toBe("complete");
    },
    60_000,
  );

  it("reaches complete with sizes capped and every file tested", async () => {
    const { w, result } = await runScale(5, 200, {
      maxLines: 240,
      allTested: true,
    });
    expect(w.untested).toEqual([]);
    expect(result.phase).toBe("complete");
  }, 60_000);
});
