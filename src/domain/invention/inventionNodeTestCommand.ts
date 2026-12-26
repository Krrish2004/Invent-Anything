/** The reason a `node --test` command is refused, or undefined when it is fine. */
export const nodeTestDirectoryReason = (
  command: readonly string[],
): string | undefined => {
  if (command[0] !== "node" || !command.slice(1).includes("--test")) {
    return undefined;
  }
  const directory = command
    .slice(1)
    .find((word) => !word.startsWith("-") && word.endsWith("/"));
  return directory === undefined
    ? undefined
    : `test_command runs node --test on a directory ("${directory}"); Node runs it as a module, not a folder of tests. List the test files (node --test test/a.test.js) or give a quoted glob ("test/**/*.test.js").`;
};
