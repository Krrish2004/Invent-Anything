import { isTestFile } from "./inventionTestDiscovery.js";

/** Folders that hold test data: input programs (`corpus`) and expected outputs (`golden`). */
const DATA_FOLDERS = new Set(["corpus", "golden"]);
/** Top-level test folders a data folder may sit directly under. */
const TEST_ROOTS = new Set(["tests", "test"]);

/** True for a path segment that names a file or a folder: not empty, `.` or `..`. */
const isPlain = (segment: string): boolean =>
  segment !== "" && segment !== "." && segment !== "..";

/**
 * True when a planned file is test data, not source: a POSIX path under a folder named `corpus` or
 * `golden` that sits at the workspace root or directly under a top-level `tests` or `test` folder,
 * such as `corpus/a.src` or `tests/golden/lexer/a.src.expected`. A leading `./` is ignored, and a
 * test file stays a test file. Test data is free of the line limit and of the red and mutation
 * checks, so a path the rule cannot place for certain is not data: one with a backslash (ledger
 * paths are POSIX), an absolute one, or one with an empty, `.` or `..` segment.
 */
export const isTestDataFile = (path: string): boolean => {
  if (path.includes("\\")) return false;
  const relative = path.replace(/^(?:\.\/)+/u, "");
  const segments = relative.split("/");
  const depth = TEST_ROOTS.has(segments[0] ?? "") ? 1 : 0;
  return (
    DATA_FOLDERS.has(segments[depth] ?? "") &&
    segments.length > depth + 1 &&
    segments.every(isPlain) &&
    !isTestFile(relative)
  );
};

/**
 * A leaf's planned files that are not test files, split into its sources and its test data, order
 * kept. The data belongs with the leaf's test files, which IA hashes and owns but does not count as
 * lines, stub or mutate. A leaf that plans only data keeps every file as a source and has no data:
 * a build needs a source file, so such a leaf is built as it was before this rule. That is also a
 * leaf that plans only tests and data, such as an end-to-end test with its corpus.
 */
export const splitTestData = (
  files: readonly string[],
): { readonly sources: string[]; readonly data: string[] } => {
  const sources = files.filter((file) => !isTestDataFile(file));
  return sources.length === 0
    ? { sources: [...files], data: [] }
    : { sources, data: files.filter((file) => isTestDataFile(file)) };
};
