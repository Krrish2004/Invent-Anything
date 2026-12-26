import { bootTestFilesOfCommand } from "./inventionBootTestCommand.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import {
  colocatedKeyOfFile,
  colocatedKeysOfTest,
  isTestFile,
} from "./inventionTestDiscovery.js";
import { isWithinSubtree } from "./inventionTreeShape.js";

/** A leading make-style `NAME=`, as in `TESTS=tests/test_a.c`. */
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*=/u;

/** A pytest `::name` or a `:line` after a file name, as in `tests/test_a.py::test_x`. */
const SELECTOR = /(\.[A-Za-z0-9]+):.*$/u;

/** A test file named as an end-to-end or integration test, such as `tests/test_e2e.c` or `test/e2e.test.mjs`. */
export const END_TO_END_FILE =
  /(?:^|[/_.-])(?:e2e|end[-_]?to[-_]?end|integration)(?:[/_.-]|$)/iu;

const normalized = (path: string): string => path.replace(/^(?:\.\/)+/u, "");

const pathsOf = (files: readonly { readonly path: string }[] = []): string[] =>
  files.map((file) => normalized(file.path));

/** True for a command word that runs `invention-diff`, the differential test runner. */
export const isDiffArgument = (arg: string): boolean =>
  arg === "invention-diff" || arg.endsWith("invention-diff");

/** A word that names a file: not a flag, with an extension on its last segment. */
const isFileWord = (word: string): boolean =>
  !word.startsWith("-") && /\.[A-Za-z0-9]+$/u.test(word);

/** A path word that is no file by its name: a folder or an extensionless script, whose tests are not known. */
const isOpaquePath = (word: string): boolean =>
  !word.startsWith("-") && word.includes("/") && !isFileWord(word);

/**
 * The files a command names: every argument that names a file, where a `NAME=a b` argument counts
 * as its words `a` and `b` and a `file::test` or `file:line` word as its file, and the boot test of
 * `make boot TEST=<name>`. Any other argument is one word, so a `sh -c` script is not opened. A
 * command with a folder or an extensionless path word after its program (`tests/e2e`, `test/e2e/`)
 * is not judged: it names nothing, because what that word runs is not known.
 */
const namedFiles = (command: readonly string[]): string[] => {
  const args = command.flatMap((arg) =>
    VARIABLE.test(arg) ? arg.replace(VARIABLE, "").split(/\s+/u) : [arg],
  );
  const words = args.map((word) => word.replace(SELECTOR, "$1"));
  // The first word is the program, such as `/usr/bin/node`.
  if (words.slice(1).some(isOpaquePath)) return [];
  const boot = bootTestFilesOfCommand(command).filter(isTestFile);
  return [...words.filter(isFileWord), ...boot].map(normalized);
};

/**
 * A leaf's own tests: its planned files that are test files, and the recorded test files of its
 * build that are colocated with one of its planned or recorded source files. A recorded test that
 * only imports the leaf's files is not its own: it may be the integration test of a split above.
 */
const ownTests = (node: InventionNode): string[] => {
  const decision = node.decision;
  if (decision?.kind !== "buildable") return [];
  const planned = (decision.files ?? []).map(normalized);
  const sources = [...planned, ...pathsOf(node.build?.files)];
  const subjects = new Set(sources.map(colocatedKeyOfFile));
  const recorded = pathsOf(node.build?.test_files).filter((test) =>
    colocatedKeysOfTest(test).some((key) => subjects.has(key)),
  );
  return [...planned.filter(isTestFile), ...recorded];
};

/**
 * Splits with integration "tests" whose test command only reruns the own tests of the leaves under
 * them, so the split checks nothing new. The command is the one the recorded build ran (reverify
 * reruns that one), else the decided `test_command`. A split is reported when its command names at
 * least one file and every named file is an own test of a leaf under it (such as
 * `npm test -- test/a.test.mjs test/b.test.mjs`, `make test TESTS=tests/test_a.c` or
 * `make boot TEST=serial`). Never reported: a command that runs `invention-diff`, a command that
 * names no test file (`make test`, plain `make boot`), a command with a folder or an extensionless
 * path word, a command that names an end-to-end test file ({@link END_TO_END_FILE}), a command
 * that names any other file (the split's own test, a built program), and a split with integration
 * "none" or unset. The node ids are sorted.
 */
export const childTestsOnlySplits = (ledger: InventionLedger): string[] => {
  const nodes = Object.values(ledger.nodes);
  return nodes
    .filter((node) => {
      const decision = node.decision;
      if (decision?.kind !== "split" || decision.integration !== "tests")
        return false;
      const command = node.build?.test_command ?? decision.test_command ?? [];
      if (command.some(isDiffArgument)) return false;
      const named = namedFiles(command);
      if (named.length === 0) return false;
      if (named.some((file) => END_TO_END_FILE.test(file))) return false;
      const own = new Set(
        nodes
          .filter((other) => isWithinSubtree(node.node_id, other.node_id))
          .flatMap(ownTests),
      );
      return named.every((file) => own.has(file));
    })
    .map((node) => node.node_id)
    .sort();
};

/** The limitation line for each split that only reruns its children's own tests. */
export const childTestsOnlyGaps = (ledger: InventionLedger): string[] =>
  childTestsOnlySplits(ledger).map(
    (id) =>
      `Split ${id}'s integration test only reruns its children's own tests, so it checks nothing new; give it a test that runs its parts together.`,
  );
