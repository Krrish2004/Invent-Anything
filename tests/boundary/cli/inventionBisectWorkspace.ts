import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { BisectSetup } from "../../../src/cli/inventionBisectRunner.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

/** What the test files of `invention-bisect` share: a temp folder with the given scripts, and a setup the tests override. */

/** A temp folder holding the given scripts (file name to source); `argv` is the command that runs one of them with node. */
export const bisectWorkspace = async (
  prefix: string,
  scripts: Record<string, string>,
) => {
  const dir = await createTestTempDirectory(prefix);
  for (const [name, body] of Object.entries(scripts))
    await writeFile(join(dir, name), body);
  const argv = (script: string, ...words: string[]) => [
    process.execPath,
    join(dir, script),
    ...words,
  ];
  return { dir, argv };
};

/** A setup with the fields the test overrides; every field of `BisectSetup` has a default here. */
export const bisectSetup = (over: Partial<BisectSetup> = {}): BisectSetup => ({
  test: null,
  subject: null,
  oracle: null,
  file: null,
  stdin: false,
  good: 0,
  bad: null,
  itemsFile: null,
  describe: null,
  timeoutMs: 20_000,
  skipStatus: 125,
  maxRuns: 64,
  ...over,
});
