import type { RepairTarget } from "../../domain/invention/inventionRepairRequests.js";
import { ok } from "../../domain/result.js";
import type { HardenContext } from "./InventionHardenLeaf.js";
import {
  A_COMMAND,
  B_COMMAND,
  GLUE_COMMAND,
} from "./InventionRepairLeafTree.fixture.js";
import { ran, WS, type BuilderStep } from "./InventionRepairLeaf.fixture.js";
import type { RepairPorts, RepairRunOptions } from "./InventionRepairLeaf.js";
import { prepareRepair } from "./InventionRepairLeafStart.js";

// The target, the run options and the scripts that the tests of repairNode and its steps share.
// The fake workspace is in InventionRepairLeaf.fixture.ts.

/** The repair target of the fixture: the failing split 1.1 over the two built leaves. */
export const target = (over: Partial<RepairTarget> = {}): RepairTarget => ({
  workspace: WS,
  node_id: "1.1",
  failure: { command: GLUE_COMMAND, output: "glue still red\n" },
  suspects: [
    {
      node_id: "1.1.1",
      title: "Reader",
      files: ["a.ts"],
      test_files: ["a.test.ts"],
      test_command: A_COMMAND,
      why: ["the output names a.ts"],
    },
    {
      node_id: "1.1.2",
      title: "Writer",
      files: ["b.ts"],
      test_files: [],
      test_command: B_COMMAND,
      why: [],
    },
  ],
  omitted: 0,
  nested: [],
  test_files: ["glue.test.ts"],
  require_red: true,
  timeout_ms: 300_000,
  ...over,
});

/** The run options of the fixture: a command builder with two attempts. */
export const runOptions = (
  over: Partial<RepairRunOptions> = {},
): RepairRunOptions => ({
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

/** The context with members of its probe or store replaced. */
export const withPorts = (
  context: HardenContext,
  over: { probe?: object; store?: object },
): HardenContext => ({
  ...context,
  probe: { ...context.probe, ...over.probe },
  store: { ...context.store, ...over.store },
});

/** The state prepared for the target as the workspace is now; a refusal fails the test with its reason. */
export const prepared = async (
  context: HardenContext,
  ports: RepairPorts,
  over: Partial<RepairTarget> = {},
) => {
  const result = await prepareRepair(
    context,
    target(over),
    runOptions(),
    ports,
  );
  if (typeof result === "string") throw new Error(result);
  return result.state;
};
