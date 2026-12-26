import { join } from "node:path";
import { inventInputSchema } from "../../domain/invention/inventionInventRequests.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import type { InventionRunRow } from "../../domain/invention/inventionRunJournal.js";
import { ok } from "../../domain/result.js";
import {
  ON_DISK,
  PARENT,
  childOf,
  nestedWorkspaces,
} from "../../../tests/fixtures/invention/nestedWorkspaces.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { inventInWorkspace } from "./InventionInventWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { withNestedPins } from "./InventionNestedPin.js";
import type {
  InventionLedgerStore,
  InventionWorkspaceConfig,
} from "./InventionServiceSupport.js";

// The script of the nested flow tests (InventionInventNestedFlow.test.ts). The parent invention in
// PARENT plans a root split into Left and Right: Left is a nested invention in the folder `left`
// and Right depends on it. The nested invention is one leaf. One fake `runTest` plays the planner,
// the builder and the test runner of every workspace, told apart by its workspace argument.

/** The workspace of the nested invention: the folder `left` of the parent. */
export const LEFT = childOf("left");

type RunTest = InventionBuildProbe["runTest"];
type RunKind = "planner" | "builder";

/** Where a scripted run differs from the nested tree whose builders pass at the first try. */
interface Script {
  /** The decision of a node, by workspace and id; undefined keeps the decision of the nested tree. */
  readonly decide?: (workspace: string, id: string) => object | undefined;
  /** False when this builder run fails; every builder run passes when absent. */
  readonly builds?: (workspace: string, id: string) => boolean;
  /** USD each planner or builder run costs; no run reports a cost when absent. */
  readonly runUsd?: number;
  readonly ceiling?: number;
  readonly childSuiteFails?: boolean;
  readonly childTestFails?: (command: readonly string[]) => boolean;
}

const PASS: InventionTestRun = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};
const CONFIG: InventionWorkspaceConfig = {
  test_runner: { command: ["vitest", "run"] },
  planner: { command: ["planner"], timeout_ms: 1000, attempts: 1 },
  builder: {
    command: ["builder"],
    concurrency: 1,
    timeout_ms: 1000,
    attempts: 1,
  },
};
const knowledge = {
  what_it_is: "x",
  what_it_does: "y",
  sources: [{ basis: "derived", reference: "r" }],
};
const SPLIT = {
  kind: "split",
  glue: "join",
  integration: "none",
  children: [
    { title: "Left", goal: "The memory manager." },
    { title: "Right", goal: "The kernel that runs on it." },
  ],
};
const NESTED = {
  kind: "buildable",
  interface: "left/src/api.ts exports the entry points.",
  approach: "A nested invention.",
  test_plan: "Its own tests.",
  estimated_loc: 1,
  depends_on: [],
  existing: { source: { kind: "invention", path: "left", runner: "node" } },
};

/** A buildable decision for the files, as a planner answers it. */
export const unit = (files: string[], depends_on: string[] = []) => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 20,
  depends_on,
  files,
});

// Right joins the nested invention to the rest. Its file is named as an integration test is
// (END_TO_END_FILE of inventionChildTestsOnly.ts): invent reports a split whose second part runs
// on its first as untested end to end, unless the part that depends plans such a file.
const RIGHT = {
  ...unit(["src/integration.ts"], ["1.1"]),
  interface: "Calls the entry points of left/src/api.ts.",
};

/** The decision of a node of the nested tree: the parent's three nodes, and the child's one leaf. */
const decisionOf = (workspace: string, id: string): object => {
  if (workspace === LEFT) return unit(["src/api.ts"]);
  if (id === "1.1") return NESTED;
  return id === "1.2" ? RIGHT : SPLIT;
};

/** Where the fixture store writes the brief of an id: `plan-1.2` for a planner, `1.2` for a builder. */
const briefPath = (workspace: string, id: string): string =>
  join(workspace, ".ia", "briefs", `${id}.md`);

/**
 * The parent workspace with a planner, a builder and a test runner configured, and the real invent
 * workflow over it. The probe is the one of the nested fixtures inside the real `withNestedPins`,
 * so a nested leaf is pinned through the child's ledger, which `readLinkedLedger` reads from
 * memory. The child's folder gets its config from the run itself.
 */
export const nestedFlow = (script: Script = {}) => {
  const env = nestedWorkspaces();
  env.configs.set(PARENT, CONFIG);
  const runs: { kind: RunKind; workspace: string; id: string }[] = [];
  const owed = new Set<string>();
  const journals = new Map<string, InventionRunRow[]>();
  // A new array for every change: reverify indexes a test listing by the array it was given.
  const tests = new Map<string, readonly string[]>();
  // The builder of a leaf writes the colocated test of each file the leaf plans.
  const writeTests = (workspace: string, id: string): void => {
    const decision = env.ledgers.get(workspace)?.nodes[id]?.decision;
    const files = decision?.kind === "buildable" ? (decision.files ?? []) : [];
    const written = files.map((file) => file.replace(/\.ts$/u, ".test.ts"));
    tests.set(workspace, [...(tests.get(workspace) ?? []), ...written]);
  };
  const runTest: RunTest = async (workspace, command) => {
    const [program] = command;
    if (workspace === LEFT && script.childTestFails?.(command))
      return ok({ ...PASS, exit_code: 1, output_tail: "FAIL api.test.ts" });
    if (
      workspace === LEFT &&
      script.childSuiteFails &&
      command.at(-1) === "run"
    )
      return ok({ ...PASS, exit_code: 1, output_tail: "FAIL child.test.ts" });
    if (program !== "planner" && program !== "builder") return ok(PASS);
    // Both commands end with the path of their brief, which ends with the node id.
    const path = command.at(-1) ?? "";
    const id = /([\d.]+)\.md$/u.exec(path)?.[1] ?? "";
    owed.add(path);
    runs.push({ kind: program, workspace, id });
    if (program === "planner") {
      const decision =
        script.decide?.(workspace, id) ?? decisionOf(workspace, id);
      const answer = JSON.stringify({ knowledge, decision });
      return ok({ ...PASS, output_tail: answer });
    }
    if (script.builds?.(workspace, id) === false)
      return ok({ ...PASS, exit_code: 1, output_tail: "build broke" });
    writeTests(workspace, id);
    return ok(PASS);
  };
  const store: InventionLedgerStore = {
    ...env.store,
    readBudget: async (workspace) =>
      ok(
        workspace === PARENT && script.ceiling !== undefined
          ? { ceiling_usd: script.ceiling }
          : null,
      ),
    readRunRows: async (workspace) =>
      ok({ rows: journals.get(workspace) ?? [] }),
    appendRunRows: async (workspace, batch) => {
      journals.set(workspace, [...(journals.get(workspace) ?? []), ...batch]);
      return ok(null);
    },
    // The cost of the run on a brief, taken once, as the claude wrapper leaves it beside the brief.
    takeRunCost: async (workspace, briefId) => {
      const ran = owed.delete(briefPath(workspace, briefId));
      const usd = ran ? script.runUsd : undefined;
      return ok(
        usd === undefined
          ? null
          : { usd, runs: 1, input_tokens: 4, output_tokens: 1 },
      );
    },
  };
  const childFiles = new Map<string, string>();
  const probe = withNestedPins({
    ...env.probe,
    measure: async (workspace, paths) =>
      ok(
        paths.map((path) => ({
          path,
          sha256:
            workspace === LEFT ? (childFiles.get(path) ?? ON_DISK) : ON_DISK,
          loc: 5,
        })),
      ),
    runTest,
    redCheck: async () => ok({ ...PASS, exit_code: 1 }),
    listTests: async (workspace) => ok(tests.get(workspace) ?? []),
    imports: async () => ok(new Map<string, readonly string[]>()),
    runnerFacts: async () =>
      ok({
        files: ["package.json"],
        packageJson: { devDependencies: { vitest: "1" } },
      }),
  });
  const context: InventionServiceContext = { ...env.context, store, probe };
  const invent = async (over: Record<string, unknown> = {}) => {
    const request = inventInputSchema.parse({
      workspace: PARENT,
      name: "Kernel",
      goal: "Boot.",
      ...over,
    });
    const result = await inventInWorkspace(context, request);
    if (!result.ok) throw result.error;
    return result.value;
  };
  const ran = (kind: RunKind): string[][] => {
    const ofKind = runs.filter((run) => run.kind === kind);
    return ofKind.map((run) => [run.workspace, run.id]);
  };
  const brief = (workspace: string, id: string): string =>
    env.briefs.get(briefPath(workspace, id))?.at(-1) ?? "";
  const plannerBriefs = (): string[] => {
    const plans = [...env.briefs].filter(([path]) => path.includes("plan-"));
    return plans.flatMap(([, texts]) => texts);
  };
  return {
    childFiles,
    ledgers: env.ledgers,
    journals,
    events: env.events,
    /** Invent in the parent workspace; the request fields of `over` replace the defaults. */
    invent,
    /** The planner or the builder runs so far, in order, each as its workspace and its node id. */
    ran,
    /** The last brief written under an id, such as `plan-1.2` or `1.2`; empty when there is none. */
    brief,
    /** Every planner brief of every workspace. */
    plannerBriefs,
  };
};
