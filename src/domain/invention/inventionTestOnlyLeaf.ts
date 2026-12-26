import { isBootTestData } from "./inventionBootTestCommand.js";
import { isTestFile } from "./inventionTestDiscovery.js";

const SHOWN_FILES = 3;

/**
 * True for a test or one of its boot inputs. Boot inputs are recorded with tests
 * and are excluded from source line counts, stubs and mutations.
 */
export const isLeafTestFile = (path: string): boolean =>
  isTestFile(path) || isBootTestData(path);

/** True when a leaf plans files and every one of them is on its test side. */
export const plansOnlyTests = (files: readonly string[] | undefined): boolean =>
  files !== undefined && files.length > 0 && files.every(isLeafTestFile);

/** Why a buildable that plans only test files is refused, or undefined when it plans source. */
export const testOnlyLeafReason = (
  files: readonly string[] | undefined,
  dependsOn: readonly string[],
): string | undefined => {
  if (files === undefined || !plansOnlyTests(files)) return undefined;
  const shown = files.slice(0, SHOWN_FILES).join(", ");
  const fold =
    dependsOn.length === 1
      ? `fold these tests into the leaf whose code they test (node ${dependsOn[0]})`
      : "fold these tests into the leaf whose code they test";
  return `Every planned file of this leaf is a test (${shown}); tests go with the code they test. Plan the source files this leaf implements with their tests, or ${fold}.`;
};
