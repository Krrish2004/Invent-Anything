import { vi } from "vitest";
import {
  hardenInventionInputSchema,
  type HardenInventionInput,
} from "../../domain/invention/inventionHardenRequests.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import { strengthenBrief } from "../../domain/invention/inventionStrengthenBrief.js";
import type { InventionSurveyRow } from "../../domain/invention/inventionSurveyJournal.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { ok } from "../../domain/result.js";
import type { HardenContext } from "./InventionHardenLeaf.js";
import {
  hardenInWorkspace,
  type HardenPorts,
} from "./InventionHardenWorkflow.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

// A fake workspace for the tests of the hardening loop: a ledger whose leaves 1.1 and 1.2 have
// passing builds, a store with a builder config and a survey journal, a probe that measures the
// recorded digests, and the loop's three ports as mocks with canned answers. Every surveyed leaf
// has four mutants, so with the default min_score of 0.6 a leaf is weak when its tests killed two
// or fewer.

export const WS = "/work/space";
const DIGEST = "a".repeat(64);

/** The builder the fake workspace configures: an explicit command with two attempts. */
export const BUILDER = {
  command: ["builder"],
  concurrency: 1,
  timeout_ms: 1000,
  attempts: 2,
};

const leaf = (id: string): InventionNode => ({
  node_id: id,
  title: `Node ${id}`,
  goal: "goal",
  knowledge: null,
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
    files: [{ path: `${id}.ts`, sha256: DIGEST, loc: 1 }],
    test_files: [],
    loc: 1,
    test_command: ["run", id],
    exit_code: 0,
    duration_ms: 1,
    upstream_build_ids: [],
  },
});

const fresh = startInvention("Thing", "goal");

/** The fake workspace's ledger: an undecided root over the built leaves 1.1 (`1.1.ts`) and 1.2 (`1.2.ts`). */
export const LEDGER: InventionLedger = {
  ...fresh,
  nodes: {
    "1": fresh.nodes["1"] as InventionNode,
    "1.1": leaf("1.1"),
    "1.2": leaf("1.2"),
  },
};

/** The mutants that survive in a leaf whose tests killed `killed` of its four mutants. */
export const survivorSites = (id: string, killed: number) =>
  Array.from({ length: 4 - killed }, (_, index) => ({
    file: `${id}.ts`,
    line: index + 1,
    operator: "===->!==",
  }));

/** The strengthen brief a survey writes for such a leaf; empty when the leaf is not weak. */
export const briefOf = (id: string, killed: number): string =>
  strengthenBrief(
    { node_id: id, title: `Node ${id}`, files: [`${id}.ts`] },
    { mutants: 4, killed, survivors: survivorSites(id, killed) },
    0.6,
  ) ?? "";

/** The journal row of such a leaf for the build the ledger records (build 1). */
export const journalRow = (id: string, killed: number): InventionSurveyRow => ({
  node_id: id,
  build_id: 1,
  at: "2026-11-27T00:00:00.000Z",
  mutants: 4,
  killed,
  score: killed / 4,
  weak: killed / 4 < 0.6,
  survivors: survivorSites(id, killed),
});

/** A survey result: for each leaf of the scene (its id and the mutants killed) a row, and a brief when it is weak. */
export const surveyed = (
  scene: Readonly<Record<string, number>>,
  limitations: readonly string[] = [],
) =>
  ok({
    ...projectInvention(LEDGER),
    survey: Object.entries(scene).map(([node_id, killed]) => ({
      node_id,
      mutants: 4,
      killed,
      score: killed / 4,
      weak: killed / 4 < 0.6,
    })),
    briefs: Object.entries(scene)
      .map(([id, killed]) => briefOf(id, killed))
      .filter((brief) => brief !== ""),
    ...(limitations.length > 0 && { limitations: [...limitations] }),
  });

/** The record of round `n`: the leaves surveyed, the weak ones and the strengthened ones. */
export const round = (
  n: number,
  ids: string[],
  weak: string[] = [],
  strengthened: string[] = [],
) => ({
  round: n,
  surveyed: ids,
  weak,
  strengthened,
  still_weak: weak.filter((id) => !strengthened.includes(id)),
});

/** The limitation line of a leaf that is still weak when the run ends. */
export const stillWeak = (id: string): string =>
  `Node ${id} is still weak; strengthen its tests by hand, or pass its equivalent mutants in ignore.`;

/** A parsed harden request for the fake workspace. */
export const hardenRequest = (
  over: Record<string, unknown> = {},
): HardenInventionInput =>
  hardenInventionInputSchema.parse({ workspace: WS, ...over });

/**
 * The fake workspace and the loop's three ports. Survey call `n` finds `scenes[n - 1]`, and the
 * last scene again once the list is used up. Every strengthening succeeds after one attempt and
 * the rebuild rebuilds nothing; a test replaces an answer with `mockResolvedValueOnce`. `journal`
 * is what `readSurveyRows` reads. A path in `digests` measures with that digest, as a file edited
 * on disk does. `over` replaces members of the store and the probe (undefined removes one).
 */
export const hardenFake = (
  scenes: readonly Readonly<Record<string, number>>[],
  over: {
    store?: Record<string, unknown>;
    probe?: Record<string, unknown>;
  } = {},
) => {
  const journal: InventionSurveyRow[] = [];
  const digests = new Map<string, string>();
  const events: InventionProgressEvent[] = [];
  const store = {
    read: async () => ok(LEDGER),
    write: async () => ok(null),
    readConfig: async () => ok({ builder: BUILDER }),
    writeBrief: async (_ws: string, id: string) => ok(`/briefs/${id}.md`),
    readSurveyRows: async () => ok({ rows: journal }),
    ...over.store,
  } as unknown as InventionLedgerStore;
  const probe = {
    measure: async (_ws: string, paths: readonly string[]) =>
      ok(
        paths.map((path) => ({
          path,
          sha256: digests.get(path) ?? DIGEST,
          loc: 1,
        })),
      ),
    runTest: async () =>
      ok({ exit_code: 0, duration_ms: 1, timed_out: false, output_tail: "" }),
    snapshotFiles: async () =>
      ok({ restore: async () => ok([]), changed: async () => ok([]) }),
    ...over.probe,
  } as unknown as HardenContext["probe"];
  const context: HardenContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
    progress: (event) => events.push(event),
  };
  let looks = 0;
  const survey = vi.fn<HardenPorts["survey"]>(async () => {
    looks += 1;
    return surveyed(scenes[Math.min(looks, scenes.length) - 1] ?? {});
  });
  const rebuild = vi.fn<HardenPorts["rebuild"]>(async () =>
    ok({ ...projectInvention(LEDGER), rebuilt: [], remaining: [] }),
  );
  const strengthen = vi.fn<HardenPorts["strengthen"]>(
    async (_context, job) => ({
      node_id: job.node_id,
      attempts: 1,
      strengthened: true,
    }),
  );
  const ports = { survey, rebuild, strengthen };
  return { context, ports, journal, digests, events };
};

/** Run the loop on a fake workspace with its ports; a refusal fails the test. */
export const harden = async (
  fake: ReturnType<typeof hardenFake>,
  over: Record<string, unknown> = {},
  signal?: AbortSignal,
) => {
  const request = hardenRequest(over);
  const result = await hardenInWorkspace(
    fake.context,
    request,
    signal,
    fake.ports,
  );
  if (!result.ok) throw result.error;
  return result.value;
};
