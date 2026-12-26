import { ok } from "../result.js";
import type { Result } from "../result.js";
import {
  KERNEL_EXPECT,
  bootExpectPath,
  bootTestFilesOfCommand,
  bootTestName,
  impliedBootFiles,
  isBootExpectFile,
  ownsKernelMain,
  withBootExpects,
} from "./inventionBootTestCommand.js";
import {
  briefDecisionSection,
  briefNodeSection,
  briefUpstreamSection,
} from "./inventionBriefSections.js";
import { parentGlue } from "./inventionBrief.js";
import { colocatedTestFile } from "./inventionColocatedTestPath.js";
import {
  compilerBuilderConventions,
  corpusTestRule,
} from "./inventionCompilerBuilderConventions.js";
import {
  driverBuilderConventions,
  isDriverWork,
} from "./inventionDriverConventions.js";
import {
  guestConventions,
  kernelBuilderConventions,
  type KernelBriefFacts,
} from "./inventionKernelConventions.js";
import { findNode, violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import type { InventionLedger } from "./inventionLedger.js";
import type { InventionNodeStatus } from "./inventionStatus.js";
import { isTestFile } from "./inventionTestDiscovery.js";
import { isLeafTestFile } from "./inventionTestOnlyLeaf.js";

/** The colocated test name for the first planned file, for example `src/a.ts` to `src/a.test.ts`. */
export const colocatedTestName = (files: readonly string[]): string => {
  const first = files[0];
  if (first === undefined) return "a colocated test file";
  const dot = first.lastIndexOf(".");
  if (dot <= first.lastIndexOf("/")) return `${first}.test`;
  return `${first.slice(0, dot)}.test${first.slice(dot)}`;
};

/**
 * The one test file IA expects for a leaf: a test file the decision plans, when it plans one, else
 * the test file of the first planned source that has one by its runner's convention (`src/a.ts`
 * gives `src/a.test.ts`, `src/fmt.c` gives `tests/test_fmt.c`, `arch/serial.c` gives
 * `tests/boot_serial.c`). The real kernel's `src/kmain.c` has no test file, so a leaf with no other
 * tested source gets the kernel's expect file. Else the colocated test name of the first source.
 */
export const expectedTestPath = (files: readonly string[]): string => {
  const sources = files.filter((file) => !isLeafTestFile(file));
  return (
    files.find(isTestFile) ??
    sources.map(colocatedTestFile).find((test) => test !== null) ??
    (ownsKernelMain(sources) ? KERNEL_EXPECT : colocatedTestName(sources))
  );
};

const tick = (path: string): string => `\`${path}\``;

/** True for a kernel boot test or an expect file: the files `make boot` reads beside the sources. */
const isBootFile = (path: string): boolean =>
  bootTestName(path) !== undefined || isBootExpectFile(path);

/**
 * The boot test files the builder of a leaf writes: the ones it plans, each planned boot test with
 * its expect file, then the files of its boot command when it has one (one command boots one test,
 * whatever its other `arch/` files imply), else the files its planned files imply.
 */
const bootFilesOf = (
  files: readonly string[],
  testCommand: readonly string[] | undefined,
): string[] => {
  const planned = withBootExpects(files.filter(isBootFile));
  const run = bootTestFilesOfCommand(testCommand);
  const rest = run.length > 0 ? run : impliedBootFiles(files);
  return [...new Set([...planned, ...rest])];
};

const bootTestText = (test: string, expect: string): string =>
  `the boot test in ${tick(test)} and its expected serial lines in ${tick(expect)}`;

const kernelLinesText = (expect: string): string =>
  `the expected serial lines of the real kernel in ${tick(expect)}`;

/** The boot files as the brief asks for them: each boot test with its expect file, and the real kernel's expect file. */
const bootTestsText = (bootFiles: readonly string[]): string =>
  bootFiles
    .flatMap((file) => {
      const expect = bootExpectPath(file);
      if (expect !== undefined) return [bootTestText(file, expect)];
      return file === KERNEL_EXPECT ? [kernelLinesText(file)] : [];
    })
    .join("; ");

/**
 * Where the tests go. A leaf without boot test files keeps the wording of every other workspace.
 * A leaf with boot test files and no command is also told the expected test of its other sources
 * (`src/console.c` beside `arch/vga.c` gives `tests/test_console.c`), when it has one.
 */
const testsLine = (
  files: readonly string[],
  testCommand: readonly string[] | undefined,
  bootFiles: readonly string[],
): string => {
  const boot = bootTestsText(bootFiles);
  if (testCommand !== undefined && corpusTestRule(testCommand) !== undefined)
    return `- IA tests this node with \`${testCommand.join(" ")}\`. Write only the planned files for that corpus run.`;
  if (boot === "")
    return testCommand === undefined
      ? `- Write the tests in one test file, \`${expectedTestPath(files)}\`. IA expects the tests at that path only.`
      : `- Write the tests that this command runs: \`${testCommand.join(" ")}\`, in one test file.`;
  if (testCommand !== undefined)
    return `- Write the tests that this command runs: \`${testCommand.join(" ")}\`. Write ${boot}.`;
  const host = expectedTestPath(files);
  const also =
    isBootFile(host) || files.every(isLeafTestFile)
      ? ""
      : `the tests of its other files in ${tick(host)}, and `;
  return `- Write ${also}${boot}. IA expects them there and nowhere else.`;
};

const whatToDo = (
  files: readonly string[],
  testCommand: readonly string[] | undefined,
  bootFiles: readonly string[],
): string => {
  const unplanned = bootFiles.filter((file) => !files.includes(file));
  return [
    "## What to do",
    "IA builds and submits this node for you.",
    `- Write exactly these files: ${[...files, ...unplanned].map(tick).join(", ")}.`,
    testsLine(files, testCommand, bootFiles),
    "- Do not write the tests anywhere else, and do not write the same tests twice.",
    "- Run the tests if you can.",
    "- Do not edit any other file. Do not call any IA tool.",
    "- Keep the implementation under 120 non-blank lines; the limit is 240 if it must spill into more files.",
  ].join("\n");
};

/** What else a builder brief can carry. */
export interface BuilderBriefExtras {
  /** True for a kernel workspace: the brief adds the kernel conventions, also for a leaf without boot test files. */
  readonly kernel?: boolean;
  readonly kernelBrief?: KernelBriefFacts;
}

/**
 * The Markdown brief for a builder IA dispatches: the node, knowledge, decision, parent glue and
 * upstream nodes, then what to write. It says IA submits, so it never names the submit tool. A leaf
 * with boot test files, or any leaf of a kernel workspace, also gets the kernel conventions.
 */
export const inventionBuilderBrief = (
  ledger: InventionLedger,
  statuses: ReadonlyMap<string, InventionNodeStatus>,
  nodeId: string,
  extras: BuilderBriefExtras = {},
): Result<string, InventionViolation> => {
  const found = findNode(ledger, nodeId);
  if (!found.ok) return found;
  const node = found.value;
  const { decision } = node;
  if (decision === null)
    return violation("not_decided", nodeId, `Node ${nodeId} has no decision.`);
  if (decision.kind !== "buildable")
    return violation(
      "not_buildable",
      nodeId,
      `Node ${nodeId} is ${decision.kind}.`,
    );
  const files = decision.files ?? [];
  const bootFiles = bootFilesOf(files, decision.test_command);
  const kernel =
    extras.kernel === true ||
    extras.kernelBrief !== undefined ||
    bootFiles.length > 0;
  const drivers = extras.kernelBrief?.drivers;
  const writable = [...files, ...bootFiles];
  const work = [node.title, node.goal, ...writable].join(" ");
  return ok(
    [
      briefNodeSection(node),
      briefDecisionSection(node),
      ...parentGlue(ledger, nodeId),
      briefUpstreamSection(ledger, statuses, node),
      kernel ? kernelBuilderConventions(bootFiles, extras.kernelBrief) : "",
      drivers !== undefined && isDriverWork(work)
        ? driverBuilderConventions({ ...drivers, files: writable })
        : "",
      kernel ? guestConventions(work) : "",
      compilerBuilderConventions({
        name: ledger.name,
        goal: ledger.nodes["1"]?.goal ?? "",
        kernel,
        files,
        ...(decision.test_command !== undefined && {
          testCommand: decision.test_command,
        }),
      }),
      whatToDo(files, decision.test_command, bootFiles),
    ]
      .filter(Boolean)
      .join("\n\n"),
  );
};
