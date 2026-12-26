import type {
  InventionBuild,
  InventionLedger,
} from "../../domain/invention/inventionLedger.js";
import { strengthenBrief } from "../../domain/invention/inventionStrengthenBrief.js";
import { ok } from "../../domain/result.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import { ran, WS, type BuilderStep } from "./InventionHardenLeaf.fixture.js";
import type {
  HardenContext,
  HardenRun,
  StrengthenJob,
} from "./InventionHardenLeaf.js";
import { prepareStrengthening } from "./InventionHardenLeafStart.js";

// The job, the builder scripts and the ledger edits that the tests of strengthenLeaf and its steps
// share. The fake workspace is in InventionHardenLeaf.fixture.ts.

/** The strengthen brief a survey writes for leaf 1.1: one surviving mutant in `a.ts`. */
export const BRIEF =
  strengthenBrief(
    {
      node_id: "1.1",
      title: "Reader",
      files: ["a.ts"],
      test_files: ["a.test.ts"],
    },
    {
      mutants: 4,
      killed: 1,
      survivors: [{ file: "a.ts", line: 3, operator: "===->!==" }],
    },
    0.6,
  ) ?? "";

/** The job for leaf 1.1 under a command builder with two attempts. */
export const job = (over: Partial<StrengthenJob> = {}): StrengthenJob => ({
  workspace: WS,
  node_id: "1.1",
  brief: BRIEF,
  builder: {
    command: ["builder"],
    concurrency: 1,
    timeout_ms: 1000,
    attempts: 2,
  },
  command: ["builder"],
  ...over,
});

/** Change the workspace's files as a builder run would: each path gets its text. */
export const write = (
  files: Map<string, string>,
  changes: Record<string, string>,
): void => {
  for (const [path, text] of Object.entries(changes)) files.set(path, text);
};

/** A builder run that writes the files, prints the text and exits with 0. */
export const edits =
  (changes: Record<string, string>, output = ""): BuilderStep =>
  (files) => {
    write(files, changes);
    return ok(ran(0, output));
  };

/** Rewrite fields of leaf 1.1's recorded build, as an earlier submit could have left them. */
export const rewriteBuild = (
  ledgers: Map<string, InventionLedger>,
  change: Partial<InventionBuild>,
): void => {
  const ledger = ledgers.get(WS);
  const node = ledger?.nodes["1.1"];
  if (ledger === undefined || node === undefined || node.build === null)
    throw new Error("Leaf 1.1 has no recorded build.");
  const build = { ...node.build, ...change };
  const nodes = { ...ledger.nodes, "1.1": { ...node, build } };
  ledgers.set(WS, { ...ledger, nodes });
};

/** The context with members of its probe or store replaced. */
export const withPorts = (
  context: HardenContext,
  over: { probe?: object; store?: object },
): HardenContext => ({
  ...context,
  probe: { ...context.probe, ...over.probe },
  store: { ...context.store, ...over.store },
});

/** The run prepared for leaf 1.1 as the workspace is now; a refusal fails the test with its reason. */
export const startedRun = async (
  context: HardenContext,
  submit: typeof submitBuildInWorkspace = submitBuildInWorkspace,
): Promise<HardenRun> => {
  const ports = { submit, signal: undefined };
  const run = await prepareStrengthening(context, job(), ports);
  if (typeof run === "string") throw new Error(run);
  return run;
};
