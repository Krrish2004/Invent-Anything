import { compositeKey } from "../unicodeCodePointOrder.js";
import {
  BOOT_SOURCE_FOLDERS,
  bootRunnerCommand,
  bootTestName,
  isBootTestData,
} from "./inventionBootTestCommand.js";
import type { InventionReportFormat } from "./inventionTestReports.js";

const COLOCATED = /^(.*)\.(?:test|spec)\.(?:ts|tsx|js|mjs)$/u;
const PY_PREFIX = /^test_(.+)\.py$/u;
const PY_SUFFIX = /^(.+)_test\.py$/u;
const GO_SUFFIX = /^(.+)_test\.go$/u;
const C_PREFIX = /^test_(.+)\.c$/u;
const CODE = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/u;

const splitPath = (path: string): { dir: string; base: string } => {
  const cut = path.lastIndexOf("/");
  return { dir: cut < 0 ? "" : path.slice(0, cut), base: path.slice(cut + 1) };
};

const stemOf = (base: string): string => {
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? base : base.slice(0, dot);
};

/** The implementation stems a test file name is colocated with, empty for non-test names. */
const subjectsOf = (base: string): string[] =>
  [COLOCATED, PY_PREFIX, PY_SUFFIX, GO_SUFFIX].flatMap((pattern) => {
    const subject = pattern.exec(base)?.[1];
    return subject === undefined ? [] : [subject];
  });

/**
 * True when a POSIX path is a test file by its runner's own default discovery:
 * a test name pattern, code under `__tests__/` (jest), JavaScript directly in
 * `test/` (mocha) or Rust directly in `tests/` (cargo). Helpers, fixtures and
 * data elsewhere under a tests folder are not tests. A kernel boot test is the
 * root `tests/boot_<name>.c` that `bootTestName` names; its `.expect` file is
 * not a test file.
 */
export const isTestFile = (path: string): boolean => {
  const { dir, base } = splitPath(path);
  const segments = dir.split("/");
  const parent = segments[segments.length - 1];
  return (
    subjectsOf(base).length > 0 ||
    (segments.includes("__tests__") && CODE.test(base)) ||
    (parent === "test" && CODE.test(base)) ||
    (parent === "tests" && base.endsWith(".rs")) ||
    (parent === "tests" && C_PREFIX.test(base)) ||
    bootTestName(path) !== undefined
  );
};

/** The (directory, stem) key a source file's colocated tests share. */
export const colocatedKeyOfFile = (file: string): string => {
  const { dir, base } = splitPath(file);
  return compositeKey([dir, stemOf(base)]);
};

/** The (directory, implementation stem) keys a test file is colocated with; none for non-test names. */
export const colocatedKeysOfTest = (test: string): string[] => {
  const { dir, base } = splitPath(test);
  // `tests/test_x.c` tests `src/x.c` and `src/x.h`: the C layout keeps tests apart from sources.
  const cSubject = C_PREFIX.exec(base)?.[1];
  const segments = dir.split("/");
  if (cSubject !== undefined && segments.at(-1) === "tests")
    return [
      compositeKey([[...segments.slice(0, -1), "src"].join("/"), cSubject]),
    ];
  // Root boot tests cover hardware sources and host tools with the same stem.
  const bootSubject = bootTestName(test);
  if (bootSubject !== undefined)
    return BOOT_SOURCE_FOLDERS.map((folder) =>
      compositeKey([folder, bootSubject]),
    );
  return subjectsOf(base).map((subject) => compositeKey([dir, subject]));
};

/** Tests for the files: colocated tests plus tests importing any of them, sorted and unique. */
export const discoverTests = (
  files: readonly string[],
  testFiles: readonly string[],
  testImports: ReadonlyMap<string, readonly string[]>,
): string[] => {
  const wanted = new Set(files);
  const subjects = new Set(files.map(colocatedKeyOfFile));
  const found = testFiles.filter(
    (test) =>
      colocatedKeysOfTest(test).some((key) => subjects.has(key)) ||
      (testImports.get(test) ?? []).some((imported) => wanted.has(imported)),
  );
  return [...new Set(found)].sort();
};

/** Most import hops followed from a file without tests of its own to the tests of its importers. */
export const IMPORTER_TEST_HOPS = 2;

/**
 * Tests for the files, or, when they have none of their own, the tests of the source files that
 * import them (up to {@link IMPORTER_TEST_HOPS} hops). A helper module is then verified through the
 * tests of the module that wraps it; the mutation survey still checks those tests catch changes.
 */
export const discoverTestsThroughImporters = (
  files: readonly string[],
  testFiles: readonly string[],
  testImports: ReadonlyMap<string, readonly string[]>,
  sourceImports: ReadonlyMap<string, readonly string[]>,
): string[] => {
  const direct = discoverTests(files, testFiles, testImports);
  if (direct.length > 0) return direct;
  const seen = new Set(files);
  let frontier = new Set(files);
  for (let hop = 0; hop < IMPORTER_TEST_HOPS; hop += 1) {
    const importers = [...sourceImports]
      .filter(
        ([file, imported]) =>
          !seen.has(file) && imported.some((path) => frontier.has(path)),
      )
      .map(([file]) => file)
      .sort();
    if (importers.length === 0) return [];
    const tests = discoverTests(importers, testFiles, testImports);
    if (tests.length > 0) return tests;
    for (const file of importers) seen.add(file);
    frontier = new Set(importers);
  }
  return [];
};

/** Runner settings declared in the workspace. */
export interface InventionTestRunner {
  readonly command: readonly string[];
  readonly focused_command?: readonly string[];
  readonly focused_pattern?: string;
  /** Which commands cannot run beside each other: the focused one, or every runner command. */
  readonly exclusive?: "focused" | "all";
  /** One command for a whole round of test files, with the report it writes; `{report}` in `args` is the report path. */
  readonly batch?: {
    /** The batched run's own runner command, when it differs from `command` (e.g. `command` is a wrapper script). */
    readonly command?: readonly string[];
    readonly args: readonly string[];
    readonly format: InventionReportFormat;
  };
}

const startsWith = (
  command: readonly string[],
  prefix: readonly string[],
): boolean =>
  prefix.length > 0 &&
  prefix.length <= command.length &&
  prefix.every((part, index) => command[index] === part);

/** True when the command is one of the runner's exclusive commands, so it must run alone. */
export const isExclusiveRun = (
  runner: InventionTestRunner | undefined,
  command: readonly string[],
): boolean => {
  if (runner?.exclusive === undefined) return false;
  const focused =
    runner.focused_command !== undefined &&
    startsWith(command, runner.focused_command);
  return runner.exclusive === "all"
    ? focused || startsWith(command, runner.command)
    : focused;
};

const matchesPattern = (pattern: string, paths: readonly string[]): boolean => {
  try {
    const expression = new RegExp(pattern, "u");
    return paths.some((path) => expression.test(path));
  } catch {
    return false;
  }
};

/** The runner command followed by the test paths; the focused command when any test matches the focused pattern. */
export const runnerCommand = (
  runner: InventionTestRunner,
  tests: readonly string[],
): string[] => {
  const runnable = tests.filter((path) => !isBootTestData(path));
  const boot = bootRunnerCommand(runner.command, runnable);
  if (boot !== undefined) return boot;
  const focused =
    runner.focused_command !== undefined &&
    runner.focused_pattern !== undefined &&
    matchesPattern(runner.focused_pattern, runnable);
  return [
    ...(focused ? (runner.focused_command ?? []) : runner.command),
    ...runnable,
  ];
};
