import { createHash } from "node:crypto";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import type { InventionSpend } from "../../domain/invention/inventionSpend.js";
import { isTestFile } from "../../domain/invention/inventionTestDiscovery.js";
import { err, ok } from "../../domain/result.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import type { HardenContext } from "./InventionHardenLeaf.js";
import { changeInWorkspace } from "./InventionLedgerCommits.js";
import type { RunResult } from "./InventionRunStart.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";
import { startInWorkspace } from "./InventionStartCommit.js";

// A fake workspace for the tests of strengthenLeaf and its steps: files in a map, a scripted builder
// and test runner, and a real ledger in which leaf 1.1 (`a.ts`, tested by `a.test.ts`) has a passing
// build recorded by a real submit, and leaf 1.2 plans `b.ts` and is not built.

type Command = Parameters<typeof changeInWorkspace>[2];

export const WS = "/work/space";
const scope = { operation: "test_operation", workspace: WS };
const sources = [{ basis: "observed" as const, reference: "r" }];
const knowledge = { what_it_is: "x", what_it_does: "y", sources };
const know = (node_id: string): Command => ({
  kind: "record_knowledge",
  node_id,
  knowledge,
});
const leaf = (node_id: string, files: string[]): Command => ({
  kind: "decide",
  node_id,
  decision: {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
    files,
  },
});
const TREE: Command[] = [
  know("1"),
  {
    kind: "decide",
    node_id: "1",
    decision: {
      kind: "split",
      glue: "join",
      integration: "none",
      children: [
        { title: "Reader", goal: "read" },
        { title: "Writer", goal: "write" },
      ],
    },
  },
  know("1.1"),
  leaf("1.1", ["a.ts"]),
  know("1.2"),
  leaf("1.2", ["b.ts"]),
];

/** The files of the workspace before any builder ran. */
export const INITIAL: Readonly<Record<string, string>> = {
  "a.test.ts": "test a\n",
  "a.ts": "export const a = 1;\n",
};

/** The test command leaf 1.1's build records. */
export const TEST_COMMAND = ["vitest", "run", "a.test.ts"];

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
 * The fake workspace. `script` holds what the next builder runs do, how the next test runs end and
 * which cost file each `takeRunCost` finds, first first; a run past its list changes nothing and
 * exits with 0, and a cost past its list is absent. `over` replaces members of the store and the
 * probe (undefined removes one).
 */
export const hardenSetup = async (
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
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  for (const command of TREE) {
    const changed = await changeInWorkspace(context, scope, command);
    if (!changed.ok)
      throw new Error(JSON.stringify([command, changed.error.userMessage]));
  }
  const built = await submitBuildInWorkspace(context, {
    workspace: WS,
    node_id: "1.1",
    files: ["a.ts"],
    test_files: ["a.test.ts"],
    edited_files: [],
    require_red: false,
    test_command: TEST_COMMAND,
    timeout_ms: 1000,
  });
  if (!built.ok) throw built.error;
  testRuns.length = 0;
  return {
    context,
    script: { builders, tests, costs },
    files,
    ledgers,
    briefs,
    testRuns,
    builderRuns,
    snapshots,
  };
};
