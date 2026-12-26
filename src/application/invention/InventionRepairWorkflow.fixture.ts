import {
  defectId,
  type DefectRow,
} from "../../domain/invention/inventionDefects.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import {
  repairInventionInputSchema,
  type RepairInventionInput,
} from "../../domain/invention/inventionRepairRequests.js";
import type { InventionRunRow } from "../../domain/invention/inventionRunJournal.js";
import { ok } from "../../domain/result.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import { changeInWorkspace } from "./InventionLedgerCommits.js";
import type { HardenContext } from "./InventionHardenLeaf.js";
import { startInWorkspace } from "./InventionStartCommit.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

// A fake workspace for the repair tests: a root over two failing splits (1.1 over a.ts and
// b.ts, 1.2 over c.ts and d.ts), the four leaves built through the real submit path and the two
// splits built with a failing `glue-test`. The store keeps the ledger, the run journal and the
// defect list in memory; the probe runs the recorded commands.

const WS = "/work/space";
const DIGEST = "a".repeat(64);
const scope = { operation: "test_operation", workspace: WS };
const sources = [{ basis: "observed" as const, reference: "r" }];
const knowledge = { what_it_is: "x", what_it_does: "y", sources };

/** The builder the fake workspace configures: an explicit command. */
export const BUILDER = {
  command: ["builder", "--brief"],
  concurrency: 1,
  timeout_ms: 1000,
  attempts: 1,
};

type Command = Parameters<typeof changeInWorkspace>[2];

const know = (node_id: string): Command => ({
  kind: "record_knowledge",
  node_id,
  knowledge,
});
const leaf = (node_id: string, file: string): Command => ({
  kind: "decide",
  node_id,
  decision: {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
    files: [file],
  },
});
const split = (node_id: string): Command => ({
  kind: "decide",
  node_id,
  decision: {
    kind: "split",
    glue: "join",
    integration: "tests",
    test_command: ["glue-test"],
    children: [
      { title: `Left ${node_id}`, goal: `left ${node_id}` },
      { title: `Right ${node_id}`, goal: `right ${node_id}` },
    ],
  },
});

/** The tree: a root over the failing splits 1.1 and 1.2, each over two leaves. */
const TREE: Command[] = [
  know("1"),
  split("1"),
  know("1.1"),
  split("1.1"),
  know("1.1.1"),
  leaf("1.1.1", "a.ts"),
  know("1.1.2"),
  leaf("1.1.2", "b.ts"),
  know("1.2"),
  split("1.2"),
  know("1.2.1"),
  leaf("1.2.1", "c.ts"),
  know("1.2.2"),
  leaf("1.2.2", "d.ts"),
];

/** The leaves in build order, each over its one source file. */
const LEAVES: readonly [string, string][] = [
  ["1.1.1", "a.ts"],
  ["1.1.2", "b.ts"],
  ["1.2.1", "c.ts"],
  ["1.2.2", "d.ts"],
];

export interface RepairOverrides {
  readonly store?: Record<string, unknown>;
  readonly probe?: Record<string, unknown>;
  readonly defects?: readonly DefectRow[];
}

/** The fake workspace, built through the real start, decide and submit paths; `over` replaces store and probe members. */
export const repairFake = async (over: RepairOverrides = {}) => {
  const ledgers = new Map<string, InventionLedger>();
  const runs: string[] = [];
  const journal: InventionRunRow[] = [];
  const defectRows: DefectRow[] = [...(over.defects ?? [])];
  const defectBatches: DefectRow[][] = [];
  const events: InventionProgressEvent[] = [];
  const store = {
    read: async (ws: string) => ok(ledgers.get(ws) ?? null),
    write: async (ws: string, ledger: InventionLedger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    readConfig: async () =>
      ok({
        test_runner: { command: ["vitest", "run"] },
        builder: BUILDER,
      }),
    writeBrief: async (_ws: string, id: string) => ok(`/briefs/${id}.md`),
    takeRunCost: async () => ok(null),
    appendRunRows: async (_ws: string, rows: readonly InventionRunRow[]) => {
      journal.push(...rows);
      return ok(null);
    },
    appendDefects: async (_ws: string, added: readonly DefectRow[]) => {
      defectBatches.push([...added]);
      defectRows.push(...added);
      return ok(null);
    },
    readDefects: async () => ok({ rows: [...defectRows] }),
    ...over.store,
  } as unknown as InventionLedgerStore;
  const probe = {
    measure: async (_ws: string, paths: readonly string[]) =>
      ok(paths.map((path) => ({ path, sha256: DIGEST, loc: 5 }))),
    runTest: async (_ws: string, command: readonly string[]) => {
      runs.push(command.join(" "));
      return ok(
        command[0] === "glue-test"
          ? {
              exit_code: 1,
              duration_ms: 1,
              timed_out: false,
              output_tail: "integration broke",
            }
          : { exit_code: 0, duration_ms: 1, timed_out: false, output_tail: "" },
      );
    },
    redCheck: async () =>
      ok({ exit_code: 1, duration_ms: 1, timed_out: false, output_tail: "" }),
    listTests: async () =>
      ok(["a.test.ts", "b.test.ts", "c.test.ts", "d.test.ts"]),
    listFiles: async () => ok([]),
    removeFiles: async () => ok([]),
    imports: async () => ok(new Map<string, readonly string[]>()),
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
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  for (const command of TREE) {
    const changed = await changeInWorkspace(context, scope, command);
    if (!changed.ok)
      throw new Error(JSON.stringify([command, changed.error.userMessage]));
  }
  const submit = async (node_id: string, files: readonly string[]) => {
    const submitted = await submitBuildInWorkspace(context, {
      workspace: WS,
      node_id,
      files: [...files],
      test_files: [],
      edited_files: [],
      require_red: false,
      test_command: files.length === 0 ? ["glue-test"] : ["run", node_id],
      timeout_ms: 1000,
    });
    if (!submitted.ok) throw submitted.error;
  };
  for (const [id, file] of LEAVES) await submit(id, [file]);
  for (const id of ["1.1", "1.2"]) await submit(id, []);
  return { context, runs, journal, defectRows, defectBatches, events, ledgers };
};

/** A parsed repair request for the fake workspace. */
export const repairRequest = (
  over: Record<string, unknown> = {},
): RepairInventionInput =>
  repairInventionInputSchema.parse({ workspace: WS, ...over });

/** An open defect row of the diff finder, for the defect-driven tests. */
export const defectRow = (
  path: string,
  patch: Partial<DefectRow> = {},
): DefectRow => ({
  at: "2026-12-01T10:00:00.000Z",
  id: defectId("diff", path),
  state: "open",
  finder: "diff",
  case: path,
  kind: "output",
  ...patch,
});
