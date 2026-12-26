import { posix } from "node:path";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { impliedBootFiles } from "../../domain/invention/inventionBootTestCommand.js";
import { RUNNER_FILES } from "../../domain/invention/inventionRunnerFiles.js";
import { isTestFile } from "../../domain/invention/inventionTestDiscovery.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";

const SKIPPED = [".ia/", "node_modules/"];

const normal = (path: string): string => posix.normalize(path);

/** Relative paths a test command names (a runner script, a test file); options and absolute paths are not. */
const commandPaths = (command: readonly string[] | undefined): string[] =>
  (command ?? [])
    .filter((arg) => !arg.startsWith("-") && !posix.isAbsolute(arg))
    .map(normal);

const ownedFiles = (ledger: InventionLedger): Set<string> => {
  const owned = new Set<string>();
  for (const node of Object.values(ledger.nodes)) {
    const { decision, build } = node;
    const decided =
      decision?.kind === "buildable" ? (decision.files ?? []) : [];
    const built = [...(build?.files ?? []), ...(build?.test_files ?? [])];
    const paths = [...decided, ...built.map((file) => file.path)].map(normal);
    const commands = [
      decision !== null && "test_command" in decision
        ? decision.test_command
        : undefined,
      build?.test_command,
    ];
    // A kernel boot test and its expect file belong to the leaf of their `arch/` source or boot
    // command, and the real kernel's expect file to the leaf of `src/kmain.c`, listed or not.
    const boot = commands.flatMap((command) =>
      impliedBootFiles(paths, command),
    );
    for (const path of [...paths, ...commands.flatMap(commandPaths), ...boot])
      owned.add(path);
  }
  return owned;
};

/**
 * Workspace source files no node owns, in directories that hold at least one owned file; the files the
 * runner scaffold writes (RUNNER_FILES, such as the C `tests/check.h`) belong to the workspace and are left out.
 * A path a node's test command names counts as owned. A test file no node owns is reported when its
 * directory holds a test file some node owns; a runner script a test command names is owned.
 * The kernel boot test files a node's files and test commands imply are owned too (`arch/x.c` owns
 * `tests/boot_x.c` and `tests/boot_x.expect`), so `tests/` counts as a folder of owned tests.
 * The probe's source scan is git-aware, so ignored files never appear; a failed scan reports nothing.
 */
export const unownedFiles = async (
  probe: InventionBuildProbe,
  workspace: string,
  ledger: InventionLedger,
  operation: string,
): Promise<readonly string[]> => {
  const owned = ownedFiles(ledger);
  if (owned.size === 0 || probe.scanSources === undefined) return [];
  const scanned = await probe.scanSources(workspace, operation);
  if (!scanned.ok) return [];
  const directories = new Set([...owned].map((path) => posix.dirname(path)));
  // A test file is reported only where some node already owns tests: a folder of the workspace's own
  // tests (kept by no leaf) is not IA's to police.
  const testDirectories = new Set(
    [...owned].filter(isTestFile).map((path) => posix.dirname(path)),
  );
  return scanned.value
    .map((file) => normal(file.path))
    .filter(
      (path) =>
        !SKIPPED.some(
          (skip) => path.startsWith(skip) || path.includes(`/${skip}`),
        ) &&
        !owned.has(path) &&
        !RUNNER_FILES.has(path) &&
        (isTestFile(path) ? testDirectories : directories).has(
          posix.dirname(path),
        ),
    )
    .sort();
};
