const HEADING = /^# Strengthen the tests of node (1(?:[.][12])*)(?: |$)/u;
const MAX_LISTED = 50;
const SAFE_WORD = /^[\w@%+=:,./-]+$/u;

/**
 * The node a strengthen brief is for: the id in the heading `strengthenBrief` writes
 * (`# Strengthen the tests of node <id> <title>`), or undefined for any other text.
 */
export const strengthenBriefNodeId = (brief: string): string | undefined =>
  HEADING.exec(brief)?.[1];

/** The paths in backticks, at most 50 of them, then the count of the rest. */
const listed = (paths: readonly string[]): string => {
  const shown = paths.slice(0, MAX_LISTED).map((path) => `\`${path}\``);
  const rest = paths.length - MAX_LISTED;
  return rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.join(", ");
};

/** A command word as a shell reads it back: quoted when it holds a space or a shell character. */
const shellWord = (word: string): string =>
  SAFE_WORD.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;

/**
 * The recorded test files win over a path the strengthen text suggests.
 * Without a recorded one the rule points at the strengthen text, which can
 * name several test files and names a boot test with its expect file.
 */
const testFilesRule = (tests: readonly string[]): string =>
  tests.length === 0
    ? "- You may add tests only to the new test files named above, and you may write the expect file named beside a boot test."
    : `- You may add tests to, or change, only these test files: ${listed(tests)}. Where the text above names another test file, use these instead.`;

const sourceFilesRule = (files: readonly string[]): string =>
  files.length === 0
    ? "- Do not change any source file."
    : `- Do not change these source files: ${listed(files)}. IA restores any you change.`;

const runRule = (command: readonly string[]): string =>
  command.length === 0
    ? "- Run the tests if you can."
    : `- Run the tests if you can: \`${command.map(shellWord).join(" ")}\`.`;

/**
 * The brief for a builder that strengthens a weak leaf's tests: the survey's strengthen brief
 * first, then the rules of the task. The rules name what IA enforces after the run (changed source
 * files are restored, unattributed files stop the attempt) and say plainly that no implementation is
 * wanted, because a builder preset's own prompt asks for one.
 */
export const hardenBrief = (
  strengthen: string,
  leaf: {
    readonly files: readonly string[];
    readonly testFiles: readonly string[];
    readonly testCommand: readonly string[];
  },
): string =>
  [
    strengthen.trimEnd(),
    "",
    "## Rules for this task",
    "",
    "- This brief asks for tests only: write no implementation. The implementation files already exist and pass their tests.",
    testFilesRule(leaf.testFiles),
    sourceFilesRule(leaf.files),
    "- Do not create other files. IA leaves unattributed files in place and stops work on this leaf.",
    runRule(leaf.testCommand),
    "- Do not call any IA tool.",
    "- If an edit listed above cannot change behaviour (an equivalent mutant), write no test for it and name its file and line in your final message.",
  ].join("\n");
