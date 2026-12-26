import { vi } from "vitest";
import {
  inventInputSchema,
  type InventInput,
} from "../../../src/domain/invention/inventionInventRequests.js";
import {
  INVENTION_LEDGER_FORMAT,
  type InventionLedger,
} from "../../../src/domain/invention/inventionLedger.js";
import { projectInvention } from "../../../src/domain/invention/inventionProjection.js";
import type { InventionResult } from "../../../src/domain/invention/inventionResults.js";
import { ok } from "../../../src/domain/result.js";
import type { NestedTally } from "../../../src/application/invention/InventionInventSpend.js";
import type { NestedInvent } from "../../../src/application/invention/InventionNestedChild.js";
import { ON_DISK, PARENT } from "./nestedWorkspaces.js";

/** An invent request on the parent workspace of the nested fixtures. */
export const nestedInput = (over: Record<string, unknown> = {}): InventInput =>
  inventInputSchema.parse({
    workspace: PARENT,
    name: "Kernel",
    goal: "Boot.",
    ...over,
  });

/** The tally of an invent run that has done nothing yet, with the given fields set. */
export const nestedTally = (over: Partial<NestedTally> = {}): NestedTally => ({
  planned: [],
  dispatched: [],
  refusals: new Map(),
  replans: { previous: new Map(), counts: new Map() },
  cancelled: false,
  ...over,
});

/**
 * The ledger of a nested invention with one leaf: unbuilt, or built from `src/pfa.c` with that
 * sha256. Its test file is recorded as the fake probe measures every file, so a ledger built
 * with `ON_DISK` matches the files on disk. Plain data cast to the ledger type.
 */
export const childLedger = (sha256?: string): InventionLedger => {
  const build = {
    build_id: 2,
    passed: true,
    attempts: 1,
    files: [{ path: "src/pfa.c", sha256, loc: 20 }],
    test_files: [{ path: "tests/test_pfa.c", sha256: ON_DISK, loc: 10 }],
    loc: 20,
    test_command: ["make", "test"],
    exit_code: 0,
    duration_ms: 1,
    upstream_build_ids: [],
  };
  const root = {
    node_id: "1",
    title: "Page frames",
    goal: "Hand out page frames.",
    knowledge: {
      what_it_is: "x",
      what_it_does: "y",
      sources: [{ basis: "derived", reference: "r" }],
    },
    decision: {
      kind: "buildable",
      interface: "i",
      approach: "a",
      test_plan: "t",
      estimated_loc: 20,
      depends_on: [],
      files: ["src/pfa.c"],
    },
    build: sha256 === undefined ? null : build,
  };
  return {
    format: INVENTION_LEDGER_FORMAT,
    version: 1,
    name: "Memory manager",
    revision: 5,
    nodes: { "1": root },
  } as unknown as InventionLedger;
};

/**
 * A fake of the invent workflow for the run of a child. It leaves `after` as the child's ledger
 * (the ledger stays as it is when none is given) and answers with the projection of that ledger
 * and the fields of `extra`. It writes the ledger map, not the store, so `writes` stays clean.
 */
export const childRun = (
  env: { readonly ledgers: Map<string, InventionLedger> },
  after?: InventionLedger,
  extra: Partial<InventionResult> = {},
) =>
  vi.fn<NestedInvent>(async (_context, request) => {
    if (after !== undefined) env.ledgers.set(request.workspace, after);
    const ledger = env.ledgers.get(request.workspace) ?? childLedger();
    return ok({ ...projectInvention(ledger), ...extra });
  });
