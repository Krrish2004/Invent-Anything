import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  KERNEL_EXPECT,
  bootRunnerCommand,
  bootTestFilesOfCommand,
  isBootTestData,
  ownsKernelMain,
  withBootExpects,
} from "../../domain/invention/inventionBootTestCommand.js";
import { expectedTestPath } from "../../domain/invention/inventionBuilderBrief.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { isTestDataFile } from "../../domain/invention/inventionTestData.js";
import {
  discoverTests,
  discoverTestsThroughImporters,
  runnerCommand,
  type InventionTestRunner,
} from "../../domain/invention/inventionTestDiscovery.js";
import { err, ok, type Result } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

/** The tests IA resolved for a node and the command that runs them. */
export interface ResolvedTests {
  readonly test_files: string[];
  readonly test_command: string[];
}

const refuse = (operation: string, userMessage: string) =>
  err<AnalysisError>(new AnalysisInputError(operation, { userMessage }));

/** A path without a leading `./`: discovery and the kernel rules compare paths as written. */
const plain = (path: string): string => path.replace(/^(?:\.\/)+/u, "");

const implementationFiles = (
  ledger: InventionLedger,
  nodeId: string,
  given: readonly string[] = [],
): string[] => {
  if (given.length > 0) return [...given];
  const node = Object.hasOwn(ledger.nodes, nodeId)
    ? ledger.nodes[nodeId]
    : undefined;
  if (node?.build != null && node.build.files.length > 0)
    return node.build.files.map((file) => file.path);
  return node?.decision?.kind === "buildable"
    ? [...(node.decision.files ?? [])]
    : [];
};

/** The colocated test name a leaf without tests should get. */
export const expectedTest = expectedTestPath;

/** The node whose tests to resolve; files given here win over its recorded and planned files. */
export interface TestTarget {
  readonly workspace: string;
  readonly node_id: string;
  readonly files?: readonly string[];
}

/** Every implementation file the ledger knows: decided leaves' planned files and recorded builds. */
const knownSources = (ledger: InventionLedger): string[] => [
  ...new Set(
    Object.values(ledger.nodes).flatMap((node) => [
      ...(node.decision?.kind === "buildable"
        ? (node.decision.files ?? [])
        : []),
      ...(node.build?.files.map((file) => file.path) ?? []),
    ]),
  ),
];

/** Direct tests, else the tests of the files importing these (read only when needed). */
const withImporterTests = async (
  context: InventionServiceContext,
  ledger: InventionLedger,
  found: {
    readonly workspace: string;
    readonly files: readonly string[];
    readonly testFiles: readonly string[];
    readonly testImports: ReadonlyMap<string, readonly string[]>;
    readonly operation: string;
  },
): Promise<Result<string[], AnalysisError>> => {
  const { workspace, files, testFiles, testImports, operation } = found;
  const direct = discoverTests(files, testFiles, testImports);
  const sources = knownSources(ledger);
  if (
    direct.length > 0 ||
    context.probe.imports === undefined ||
    sources.length === 0
  )
    return ok(direct);
  const read = await context.probe.imports(workspace, sources, operation);
  if (!read.ok) return read;
  return ok(
    discoverTestsThroughImporters(files, testFiles, testImports, read.value),
  );
};

/** The test command the target node's own decision carries, when it has one. */
const nodeCommand = (
  ledger: InventionLedger,
  nodeId: string,
): string[] | undefined => {
  const decision = Object.hasOwn(ledger.nodes, nodeId)
    ? ledger.nodes[nodeId]?.decision
    : undefined;
  return decision?.kind === "buildable" || decision?.kind === "split"
    ? decision.test_command?.slice()
    : undefined;
};

/**
 * What discovery gives a leaf: the command the workspace runner builds for the tests found for its
 * files, and the test files its build records. Undefined when there is nothing to run. A kernel boot
 * test is two files, so the expect file of each boot test is a test file too, but never a word of the
 * command: `make test` would take it for a host goal. The leaf that owns `src/kmain.c` also boots the
 * real kernel with plain `make boot` against `tests/boot_kernel.expect`, even when no test was found.
 */
export const discoveredTests = (
  runner: InventionTestRunner,
  files: readonly string[],
  tests: readonly string[],
): ResolvedTests | undefined => {
  const runnable = tests.filter(
    (path) => !isBootTestData(path) && !isTestDataFile(path),
  );
  const kernel = ownsKernelMain(files)
    ? bootRunnerCommand(runner.command, runnable, true)
    : undefined;
  if (kernel !== undefined)
    return {
      test_files: [...new Set([...withBootExpects(tests), KERNEL_EXPECT])],
      test_command: kernel,
    };
  if (runnable.length === 0) return undefined;
  return {
    test_files: withBootExpects(tests),
    test_command: runnerCommand(runner, runnable),
  };
};

/**
 * Resolve a node's test files and command. A node with its own test command keeps it, and a kernel
 * boot command names its test files (`make boot TEST=x` reads `tests/boot_x.c` and
 * `tests/boot_x.expect`). Any other node gets what the workspace's runner config and test listing
 * give: see {@link discoveredTests}.
 */
export const resolveTests = async (
  context: InventionServiceContext,
  ledger: InventionLedger,
  target: TestTarget,
  operation: string,
): Promise<Result<ResolvedTests, AnalysisError>> => {
  const { workspace, node_id: nodeId } = target;
  const own = nodeCommand(ledger, nodeId);
  if (own !== undefined)
    return ok({ test_files: bootTestFilesOfCommand(own), test_command: own });
  const { store, probe } = context;
  if (
    store.readConfig === undefined ||
    probe.listTests === undefined ||
    probe.imports === undefined
  )
    return refuse(
      operation,
      "This server cannot resolve tests; give test_files and test_command.",
    );
  const config = await store.readConfig(workspace, operation);
  if (!config.ok) return config;
  const runner = config.value.test_runner;
  if (runner === undefined)
    return refuse(
      operation,
      "Declare test_runner in .ia/config.json, or give test_command.",
    );
  // A plan may write `./arch/serial.c` or `./src/kmain.c`; its tests are those of the plain path.
  const files = implementationFiles(ledger, nodeId, target.files).map(plain);
  const listed = await probe.listTests(workspace, operation);
  if (!listed.ok) return listed;
  const imports = await probe.imports(workspace, listed.value, operation);
  if (!imports.ok) return imports;
  const tests = await withImporterTests(context, ledger, {
    workspace,
    files,
    testFiles: listed.value,
    testImports: imports.value,
    operation,
  });
  if (!tests.ok) return tests;
  const found = discoveredTests(runner, files, tests.value);
  return found === undefined
    ? refuse(
        operation,
        `No tests found for node ${nodeId}; write ${expectedTest(files)} or give test_files and test_command.`,
      )
    : ok(found);
};
