import { admitBuild } from "../../domain/invention/inventionBuild.js";
import { colocatedTestPath } from "../../domain/invention/inventionColocatedTestPath.js";
import { hardenBrief } from "../../domain/invention/inventionHardenBrief.js";
import type { InventionBuild } from "../../domain/invention/inventionLedger.js";
import { passingBuildId } from "../../domain/invention/inventionStatus.js";
import { isLeafTestFile } from "../../domain/invention/inventionTestOnlyLeaf.js";
import { readyToBuild } from "./InventionArchitectureGate.js";
import { attemptBrief } from "./InventionAttemptSnapshot.js";
import type {
  HardenContext,
  HardenRun,
  StrengthenJob,
} from "./InventionHardenLeaf.js";
import { messageOf } from "./InventionRunStart.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

const OPERATION = "harden_invention";
/** The line of a strengthen brief that names the file for new tests; written only for a source file with a test path convention. */
const NAMES_NEW_TESTS = /^Write the new tests in /mu;

/**
 * The leaf's source and test paths. A test file or a boot expect file recorded among the build's
 * files is on the test side, as everywhere in IA: the builder may change it.
 */
export const hardenPaths = (build: InventionBuild) => {
  const recorded = build.files.map((file) => file.path);
  const tests = [
    ...new Set([
      ...build.test_files.map((file) => file.path),
      ...recorded.filter((path) => isLeafTestFile(path)),
    ]),
  ];
  const sources = recorded.filter((path) => !tests.includes(path));
  const colocated = sources.flatMap((path) => colocatedTestPath(path) ?? []);
  const paths = [...new Set([...sources, ...tests, ...colocated])];
  return { tests, sources, paths };
};

/**
 * What must hold before a builder is paid: the ledger would take a build of the leaf, the leaf has
 * a passing build and a file for new tests, and IA can write the brief and put the leaf's files
 * back. Gives the run, or the reason there is none. The run holds a snapshot of the leaf's sources,
 * its tests and the colocated test path of each source, the workspace's file list, and the brief;
 * a stale cost of the node is dropped.
 */
export const prepareStrengthening = async (
  context: HardenContext,
  job: StrengthenJob,
  ports: Pick<HardenRun, "submit" | "signal">,
): Promise<HardenRun | string> => {
  const { store, probe } = context;
  const { workspace, node_id: id } = job;
  const loaded = await loadInventionLedger(store, workspace, OPERATION);
  if (!loaded.ok) return messageOf(loaded.error);
  const architecture = await readyToBuild(
    store,
    workspace,
    loaded.value,
    OPERATION,
  );
  if (!architecture.ok) return messageOf(architecture.error);
  // A build the ledger would refuse (an open decomposition) is not worth a builder run.
  const admitted = admitBuild(loaded.value, id);
  if (!admitted.ok) return admitted.error.message;
  const { build } = admitted.value;
  if (build === null || passingBuildId(admitted.value) === null)
    return `Node ${id} has no passing build, so it has no tests to strengthen.`;
  const { sources, tests, paths } = hardenPaths(build);
  if (tests.length === 0 && !NAMES_NEW_TESTS.test(job.brief))
    return `Node ${id} records no test file and its sources have no test path convention, so a builder has no file to write tests in; add a test by hand.`;
  const { snapshotFiles } = probe;
  if (snapshotFiles === undefined)
    return "This IA cannot snapshot files, so it cannot put a leaf back after a builder changed it.";
  const { writeBrief } = store;
  if (writeBrief === undefined) return "This IA cannot write a builder brief.";
  const snapshot = await snapshotFiles(workspace, paths, OPERATION);
  if (!snapshot.ok) return messageOf(snapshot.error);
  const listed = await probe.listFiles?.(workspace, OPERATION);
  // A cost file that an earlier run left behind is not the cost of this one.
  await store.takeRunCost?.(workspace, id, OPERATION);
  return {
    ...ports,
    context,
    job,
    original: loaded.value,
    sources,
    snapshot: snapshot.value,
    before: listed?.ok === true ? listed.value : undefined,
    text: hardenBrief(job.brief, {
      files: sources,
      testFiles: tests,
      testCommand: build.test_command,
    }),
    writeBrief: attemptBrief(snapshot.value, writeBrief),
  };
};
