import { nodeTestDirectoryReason } from "./inventionNodeTestCommand.js";
import { isTestFile } from "./inventionTestDiscovery.js";

const SCRIPT = /\.(?:js|mjs|cjs|ts|py)$/u;
const QUOTE_LIMIT = 80;

const quoted = (word: string): string => word.slice(0, QUOTE_LIMIT);

/** The reason the program word cannot be spawned, or undefined when it can be. */
const programReason = (program: string): string | undefined => {
  if (/\s/u.test(program)) {
    return `test_command's first element "${quoted(program)}" holds a whole command; give each word as its own element, e.g. ["npm","test","--","test/cli.test.js"].`;
  }
  if (isTestFile(program) || SCRIPT.test(program)) {
    return `test_command starts with the test file "${quoted(program)}"; start with the program that runs it, e.g. ["node","--test","${quoted(program)}"].`;
  }
  return undefined;
};

/** The reason a new test_command is refused, or undefined when it is fine. */
export const unrunnableTestCommandReason = (
  command: readonly string[],
): string | undefined => {
  const program = command[0];
  return (
    (program === undefined ? undefined : programReason(program)) ??
    nodeTestDirectoryReason(command)
  );
};
