import { createHash } from "node:crypto";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type {
  InventionResult,
  InventionTestRun,
} from "../../domain/invention/inventionResults.js";
import type { InventionSpend } from "../../domain/invention/inventionSpend.js";
import { isTestFile } from "../../domain/invention/inventionTestDiscovery.js";
import { err, ok, type Result } from "../../domain/result.js";
import { vi } from "vitest";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import type { HardenContext } from "./InventionHardenLeaf.js";
import { changeInWorkspace } from "./InventionLedgerCommits.js";
import type { RepairPorts } from "./InventionRepairLeaf.js";
import {
  A_COMMAND,
  B_COMMAND,
  GLUE_COMMAND,
  TREE,
} from "./InventionRepairLeafTree.fixture.js";
import type { RunResult } from "./InventionRunStart.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";
import { startInWorkspace } from "./InventionStartCommit.js";

// A fake workspace for the tests of repairNode and its steps: files in a map, a scripted builder
// and test runner, and a ledger whose failing node 1.1 (a split over the leaves 1.1.1 `a.ts` and
// 1.1.2 `b.ts`) has a failed integration build, while both leaves have passing builds recorded
// by a real submit. Leaf 1.1.2 records no test file: a `b.test.ts` the builder writes is a new
// colocated test of it. The tree is in InventionRepairLeafTree.fixture.ts.

export const WS = "/work/space";
const scope = { operation: "test_operation", workspace: WS };

/** The files of the workspace before any builder ran. */
export const INITIAL: Readonly<Record<string, string>> = {
  "a.test.ts": "test a\n",
  "a.ts": "export const a = 1;\n",
  "b.ts": "export const b = 2;\n",
  "glue.test.ts": "test glue\n",
};

/** The digest the fake probe measures for a file's text. */
export const digest = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

/** A builder or test run that exited with the code and printed the text. */
export const ran = (exit_code: number, output_tail = ""): InventionTestRun => ({
  exit_code,
  duration_ms: 1,
  timed_out: false,
  output_tail,
});

/** A port answer that refuses with the message. */
export const refused = (userMessage: string) =>
  err(new AnalysisInputError("test_operation", { userMessage }));

/** One scripted builder run: what it does to the files, and how it ends. */
export type BuilderStep = (files: Map<string, string>) => RunResult;

/** An in-memory stand-in for the file snapshot adapter: an absent file is not remembered. */
const snapshotOf = (files: Map<string, string>, paths: readonly string[]) => {
  const kept = new Map<string, string>();
  for (const path of paths) {
    const text = files.get(path);
    if (text !== undefined) kept.set(path, text);
  }
  const differing = (only?: readonly string[]) =>
    [...kept]
      .filter(([path, text]) => files.get(path) !== text)
      .map(([path]) => path)
      .filter((path) => only?.includes(path) ?? true)
      .sort();
  return {
    restore: async (only?: readonly string[]) => {
      const back = differing(only);
      for (const path of back) files.set(path, kept.get(path) ?? "");
      return ok(back);
    },
    changed: async () => ok(differing()),
  };
};

/**
 * The fake workspace. `script` holds what the next builder runs do, how the next test runs end
 * and which cost file each `takeRunCost` finds, first first; a run past its list changes nothing
 * and exits with 0, and a cost past its list is absent. `over` replaces members of the store and
 * the probe (undefined removes one). `reverify` stands in for the rebuild port with the
 * projection of the ledger as its last answer; a test replaces it with `mockResolvedValueOnce`.
 */
export const repairSetup = async (
  over: {
    probe?: Record<string, unknown>;
    store?: Record<string, unknown>;
  } = {},
) => {
  const files = new Map(Object.entries(INITIAL));
  const ledgers = new Map<string, InventionLedger>();
  const builders: BuilderStep[] = [];
  const tests: InventionTestRun[] = [];
  const costs: (InventionSpend | null)[] = [];
  const briefs: string[] = [];
  const testRuns: string[] = [];
  const builderRuns: string[][] = [];
  const snapshots: string[][] = [];
  const measured = (path: string) => ({
    path,
    sha256: digest(files.get(path) ?? ""),
    loc: 5,
  });
  const store = {
    read: async (ws: string) => ok(ledgers.get(ws) ?? null),
    write: async (ws: string, ledger: InventionLedger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    readConfig: async () => ok({ test_runner: { command: ["vitest", "run"] } }),
    writeBrief: async (_ws: string, id: string, text: string) => {
      briefs.push(text);
      return ok(`/briefs/${id}.md`);
    },
    takeRunCost: async () => ok(costs.shift() ?? null),
    ...over.store,
  } as unknown as InventionLedgerStore;
  const probe = {
    measure: async (_ws: string, paths: readonly string[]) => {
      const missing = paths.find((path) => !files.has(path));
      return missing === undefined
        ? ok(paths.map((path) => measured(path)))
        : refused(`File "${missing}" does not exist in the workspace.`);
    },
    runTest: async (_ws: string, command: readonly string[]) => {
      if (command[0] !== "builder") {
        testRuns.push(command.join(" "));
        return ok(tests.shift() ?? ran(0));
      }
      builderRuns.push([...command]);
      return builders.shift()?.(files) ?? ok(ran(0));
    },
    listTests: async () =>
      ok([...files.keys()].filter((path) => isTestFile(path)).sort()),
    listFiles: async () => ok([...files.keys()].sort()),
    removeFiles: async (_ws: string, paths: readonly string[]) =>
      ok(paths.filter((path) => files.delete(path))),
    imports: async () => ok(new Map<string, readonly string[]>()),
    snapshotFiles: async (_ws: string, paths: readonly string[]) => {
      snapshots.push([...paths]);
      return ok(snapshotOf(files, paths));
    },
    ...over.probe,
  } as unknown as HardenContext["probe"];
  const context: HardenContext = { store, probe, queue: new WorkspaceQueue() };
  const submit = async (
    node_id: string,
    files: string[],
    test_files: string[],
    test_command: readonly string[],
  ): Promise<void> => {
    const built = await submitBuildInWorkspace(context, {
      workspace: WS,
      node_id,
      files,
      test_files,
      edited_files: [],
      require_red: false,
      test_command: [...test_command],
      timeout_ms: 1000,
    });
    if (!built.ok) throw built.error;
  };
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  for (const command of TREE) {
    const changed = await changeInWorkspace(context, scope, command);
    if (!changed.ok)
      throw new Error(JSON.stringify([command, changed.error.userMessage]));
  }
  tests.push(ran(0));
  await submit("1.1.1", ["a.ts"], ["a.test.ts"], A_COMMAND);
  tests.push(ran(0));
  await submit("1.1.2", ["b.ts"], [], B_COMMAND);
  tests.push(ran(1, "glue still red"));
  await submit("1.1", [], ["glue.test.ts"], GLUE_COMMAND);
  testRuns.length = 0;
  const ledger = ledgers.get(WS);
  if (ledger === undefined) throw new Error("The workspace has no ledger.");
  const base = projectInvention(ledger);
  // The parameters are the port's, so a test can read the request back from `mock.calls`.
  const reverify = vi.fn(
    async (
      ..._args: Parameters<RepairPorts["reverify"]>
    ): Promise<Result<InventionResult, AnalysisError>> =>
      ok({ ...base, rebuilt: [] }),
  );
  const ports: RepairPorts = { reverify };
  return {
    context,
    script: { builders, tests, costs },
    ports,
    reverify,
    base,
    files,
    ledgers,
    briefs,
    testRuns,
    builderRuns,
    snapshots,
  };
};
