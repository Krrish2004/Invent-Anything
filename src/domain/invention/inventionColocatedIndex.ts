import {
  colocatedKeyOfFile,
  colocatedKeysOfTest,
} from "./inventionTestDiscovery.js";

/** The workspace's test files by the (directory, implementation stem) they are colocated with. */
export type ColocatedIndex = ReadonlyMap<string, readonly string[]>;

/**
 * Index the test files once, so finding a leaf's colocated tests costs a lookup per file instead
 * of a pattern match per test file (reverify asks this for every leaf, on a list of thousands).
 */
export const colocatedIndex = (
  testFiles: readonly string[],
): ColocatedIndex => {
  const index = new Map<string, string[]>();
  for (const test of testFiles)
    for (const key of colocatedKeysOfTest(test))
      index.set(key, [...(index.get(key) ?? []), test]);
  return index;
};

/** The colocated tests of the files, sorted and unique: `discoverTests` without imports. */
export const colocatedTestsFrom = (
  index: ColocatedIndex,
  files: readonly string[],
): string[] => {
  const found = new Set<string>();
  for (const file of files)
    for (const test of index.get(colocatedKeyOfFile(file)) ?? [])
      found.add(test);
  return [...found].sort();
};
