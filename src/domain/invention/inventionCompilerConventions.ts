import { depthOf } from "./inventionTreeShape.js";

/** The kind of language implementation an invention's name and root goal describe. */
export type CompilerKind = "compiler" | "interpreter";

/** What the kind is read from: the invention's name and root goal, and whether the workspace is a kernel workspace. */
export interface CompilerGoal {
  readonly name: string;
  readonly goal: string;
  /** True for a kernel workspace, which has its own conventions and never gets these. */
  readonly kernel?: boolean;
}

/** What the planner section is built from: the goal, the node being planned and the argv of `ia invention-diff` on this machine. */
export interface CompilerPlannerInput extends CompilerGoal {
  readonly nodeId: string;
  readonly diffCommand?: readonly string[];
}

/** Nodes at this depth or above get every rule; deeper nodes plan leaves and get the leaf rules only. */
const FULL_LIST_MAX_DEPTH = 2;
const DIFF_COMMAND = "invention-diff";
const FUZZ_COMMAND = "invention-fuzz";

// A word may not touch a letter on either side: `tiny_compiler` and `Compilers` count, `decompiler` and `compilation` do not.
const COMPILER =
  /(?<!\p{L})(?:compilers?|transpilers?|assemblers?|code[-\s]+generators?)(?!\p{L})/iu;
const INTERPRETER =
  /(?<!\p{L})(?:interpreters?|byte[-\s]?codes?|virtual[-\s]+machines?|programming[-\s]+languages?)(?!\p{L})/iu;
const SELF_HOSTING =
  /(?<!\p{L})(?:self[-\s]?host(?:ing|ed)|bootstrap(?:s|ped|ping)?|compiles?[-\s]+itself)(?!\p{L})/iu;

const FIXPOINT_RULE =
  "Self-hosting: a fixpoint test on a split near the root, a differential test whose subject is the compiler built by the reference, whose oracle is the compiler built by itself, and whose corpus is the compiler's own source files, so that the outputs of stage 2 and stage 3 are identical.";

/** True when the name or the goal holds the words; each is read alone, so words split between the two do not count. */
const holds = (words: RegExp, goal: CompilerGoal): boolean =>
  words.test(goal.name) || words.test(goal.goal);

/**
 * The kind an invention reads as, from whole words of its name or of its root goal in any letter
 * case, or undefined for another invention and for a kernel workspace. A compiler, transpiler,
 * assembler or code generator is a `compiler`; else an interpreter, bytecode, a virtual machine or
 * a programming language is an `interpreter`. The compiler words win when both kinds are named.
 */
export const compilerKindOf = (
  goal: CompilerGoal,
): CompilerKind | undefined => {
  if (goal.kernel === true) return undefined;
  if (holds(COMPILER, goal)) return "compiler";
  return holds(INTERPRETER, goal) ? "interpreter" : undefined;
};

interface Rule {
  /** True for a rule the planner of a single leaf needs; the other rules shape the tree near the root. */
  readonly leaf: boolean;
  readonly text: string;
}

const leafRule = (text: string): Rule => ({ leaf: true, text });
const treeRule = (text: string): Rule => ({ leaf: false, text });

/** Every rule in brief order; an interpreter gets no words about back ends and no fixpoint rule. */
const rulesOf = (kind: CompilerKind, selfHosting: boolean): Rule[] => {
  const compiler = kind === "compiler";
  const backEnds = compiler ? "back ends included, " : "";
  const runs = compiler ? "compiles and runs it" : "runs it";
  const cases = compiler ? "compile-and-run cases" : "cases";
  return [
    leafRule(
      "Shared forms first. Each form passed between stages (tokens, the syntax tree, each intermediate representation) is its own leaf: data types, a printer and a reader of one stable text form, and an invariant check. These leaves come first; every stage leaf lists them in depends_on and never defines them again.",
    ),
    leafRule(
      `One leaf per stage or pass, ${backEnds}in its own file. Use the configured test_runner for pass tests, and give corpus checks their own test_command. A pass test reads a small input in the stage's text form, compares the printed output with expected text, and checks invariants without running earlier stages. Put expected text in the test or in planned files under tests/golden/.`,
    ),
    treeRule(
      "The reference is existing software, not code to build: an existing leaf that pins the installed tool (source kind tool, with its version_command). Plan a reference of your own only for a new language.",
    ),
    treeRule(
      `Drivers are leaves: a driver takes one source file, ${runs}, prints the program's output (error text on stdout too) and passes on the exit code. Plan one for the subject, and one for the reference if it needs wrapping. A driver script ends with exec of the program it runs, so that a time limit stops that program. In an argv, name what runs the script first (sh bin/run, node bin/run.mjs): a file a builder writes is not executable.`,
    ),
    treeRule(
      'The root split has integration "tests" and a differential test against the reference over a corpus (see Rules). When the driver can run a program as of each stage, add --stages, a JSON array of objects with the keys name (lower case, the word in the file name of its pass) and argv, in pipeline order, so that a failing case names the first stage that differs.',
    ),
    treeRule(
      "Golden files, where no reference exists and for ill-formed programs: --expected-ext .expected in place of --oracle. The expected stdout of corpus/a.src is corpus/a.src.expected; the expected exit code is 0, or the number in corpus/a.src.exit. Every rejected program needs its message and a non-zero exit code, never a crash.",
    ),
    treeRule(
      "Fuzzing near the root: a generator leaf (a program that takes a seed as its last argument, prints one valid program and uses nothing random but the seed) and a split that runs ia invention-fuzz with fixed seeds. Once the fault of a failing seed is understood, add its reduced input to the corpus by hand, with the reference's output as its expected file.",
    ),
    treeRule(
      "Conformance: never plan an external suite as leaf files. It is vendored as plain files (not a nested git checkout, which sandbox copies leave out), a sha256 manifest lists its files, and an existing leaf (source kind file) pins the manifest: copy its path and sha256 from the goal, or decide the node blocked and say what is missing. A split runs it with --manifest, --expected-failures and --summary. Each such split has its own expected-failures file (one `<path>: <reason>` per line): a line that names no case of that split's corpus fails the run. The file names only cases the goal leaves out, each with the feature as its reason; never add a case because it fails. A short list is a planned file of the driver leaf and counts as its lines; a long one must already be in the workspace, like the suite.",
    ),
    leafRule(
      "Test data: never plan a leaf that holds only test programs or expected files. Put a few short programs in the leaf of the stage or driver they test, under corpus/ or tests/golden/; IA counts their lines as lines of that leaf. estimated_loc counts source lines, not tests.",
    ),
    leafRule(
      "No test_command that is an inline script (node -e, python -c, a shell one-liner): a check is a test file or a differential run.",
    ),
    treeRule(
      `One test command must end within five minutes: about 300 ${cases} at most. A split has one test_command, so give each end-to-end run its own split, and a larger suite several splits, one glob each.`,
    ),
    treeRule(
      "Test programs must mean one thing: no undefined or unspecified behaviour, bounded loops.",
    ),
    ...(compiler && selfHosting ? [treeRule(FIXPOINT_RULE)] : []),
  ];
};

/** The line that names the fuzz runner: the differential runner's argv with its last word replaced. */
const fuzzLine = (diffCommand: readonly string[]): string =>
  `Fuzz runner on this machine (give it --generator, --subject and --oracle as JSON argv arrays, and --ext the extension of a source file): ${JSON.stringify([...diffCommand.slice(0, -1), FUZZ_COMMAND])}`;

/** Two example test commands built on the machine's differential runner, and the fuzz runner when its name can be derived; each argv ends its line. */
const examplesOf = (diffCommand: readonly string[] | undefined): string => {
  if (diffCommand === undefined || diffCommand.length === 0) return "";
  const argv = (words: readonly string[]): string => JSON.stringify(words);
  const subject = ["--subject", argv(["sh", "bin/run"])];
  const golden = [
    ...subject,
    "--expected-ext",
    ".expected",
    "--corpus",
    "corpus/errors/*.src",
  ];
  const suite = [
    ...subject,
    "--oracle",
    argv(["sh", "bin/ref"]),
    "--corpus",
    "third_party/suite/tests/*.src",
    "--manifest",
    "third_party/suite/SHA256SUMS",
    "--expected-failures",
    "conformance/expected-failures.txt",
    "--summary",
  ];
  return [
    `Golden example, test_command: ${argv([...diffCommand, ...golden])}`,
    `Suite example, test_command: ${argv([...diffCommand, ...suite])}`,
    ...(diffCommand.at(-1) === DIFF_COMMAND ? [fuzzLine(diffCommand)] : []),
  ].join("\n");
};

/**
 * The section `## Compiler conventions` of the planning brief, or the empty string when the
 * invention reads as neither a compiler nor an interpreter. Nodes of depth 0 to 2 get every rule
 * and, when the machine's differential runner is known, example test commands; deeper nodes get
 * only the leaf rules, in the same words.
 */
export const compilerPlannerConventions = (
  input: CompilerPlannerInput,
): string => {
  const kind = compilerKindOf(input);
  if (kind === undefined) return "";
  const full = depthOf(input.nodeId) <= FULL_LIST_MAX_DEPTH;
  const rules = rulesOf(kind, holds(SELF_HOSTING, input));
  const shown = full ? rules : rules.filter((rule) => rule.leaf);
  const article = kind === "compiler" ? "a compiler" : "an interpreter";
  const section = [
    "## Compiler conventions",
    "",
    `This invention reads as ${article} because its name or goal says so; ignore this section if it is not a language implementation.`,
    ...shown.map((rule) => `- ${rule.text}`),
  ].join("\n");
  const examples = full ? examplesOf(input.diffCommand) : "";
  return examples === "" ? section : `${section}\n\n${examples}`;
};
