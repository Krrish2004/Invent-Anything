/** The expect file of the real kernel (`src/kmain.c`): plain `make boot` compares the serial output with it. */
export const KERNEL_EXPECT = "tests/boot_kernel.expect";

const KERNEL_MAIN = "src/kmain.c";
const KERNEL_TOOL = "tools/kernel.c";
const BOOT_TEST = /^tests\/boot_([^/]+)\.c$/u;
const BOOT_EXPECT = /^tests\/boot_([^/]+)\.expect$/u;
/** Side inputs passed directly from the kernel Makefile to the boot harness. */
export const BOOT_HARNESS_SIDE_INPUTS = [
  { suffix: "trace", flag: "trace", label: "a trace file" },
  { suffix: "tests", flag: "guest-tests", label: "a guest test list" },
  { suffix: "dialog", flag: "dialog", label: "a dialog file" },
  { suffix: "image", flag: "image", label: "a guest image" },
  { suffix: "sweep", flag: "sweep", label: "a sweep file" },
] as const;
const BOOT_SIDE = new RegExp(
  `^(tests/boot_[A-Za-z0-9_]+)(?:\\.(?:qemu|repeat|${BOOT_HARNESS_SIDE_INPUTS.map(({ suffix }) => suffix).join("|")})|(?:\\.[A-Za-z0-9_-]+)?\\.frame)$`,
  "u",
);
const BOOT_SOURCE = /^([^/]+)\/([^/]+)\.([chSs])$/u;
/** Root source folders that share the boot test naming convention. */
export const BOOT_SOURCE_FOLDERS: readonly string[] = [
  "arch",
  "drivers",
  "tools",
];
const NAME = /^[A-Za-z0-9_]+$/u;
/** The real kernel's name: `make boot TEST=kernel` is refused. */
const RESERVED = "kernel";
const TEST_VARIABLE = "TEST=";
const MAKE_VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*=/u;
const SAFE = /^[\w@%+=:,./-]+$/u;

const quote = (word: string): string =>
  SAFE.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;

/** The text when it is a boot test name, the one naming rule: `[A-Za-z0-9_]+` and not `kernel`. */
const asName = (text: string | undefined): string | undefined => {
  if (text === undefined || text === RESERVED) return undefined;
  return NAME.test(text) ? text : undefined;
};

const testOf = (name: string): string => `tests/boot_${name}.c`;
const expectOf = (name: string): string => `tests/boot_${name}.expect`;

/**
 * The name a boot test runs as: `x` for exactly `tests/boot_x.c` at the workspace root, undefined
 * for any other path (a nested `pkg/tests/boot_x.c` is no boot test, and `kernel` is reserved).
 * Paths are read as written: workspace-relative, without a leading `./`.
 */
export const bootTestName = (path: string): string | undefined =>
  asName(BOOT_TEST.exec(path)?.[1]);

/** True for exactly `tests/boot_<name>.expect` at the workspace root, the real kernel's {@link KERNEL_EXPECT} included. */
export const isBootExpectFile = (path: string): boolean =>
  path === KERNEL_EXPECT || asName(BOOT_EXPECT.exec(path)?.[1]) !== undefined;

/** The expect file a boot test owns, `tests/boot_x.c` to `tests/boot_x.expect`; undefined for other paths. */
export const bootExpectPath = (path: string): string | undefined => {
  const name = bootTestName(path);
  return name === undefined ? undefined : expectOf(name);
};

/** The tests in order, then the expect file of each boot test among them, without duplicates. */
export const withBootExpects = (tests: readonly string[]): string[] => {
  const expects = tests.flatMap((test) => bootExpectPath(test) ?? []);
  return [...new Set([...tests, ...expects])];
};

/**
 * The test files a boot command reads: `make boot TEST=x` gives `tests/boot_x.c` and
 * `tests/boot_x.expect`, plain `make boot` (or an empty `TEST=`) the real kernel's expect file.
 * Further words must all be `NAME=value` make variables, and the last `TEST=` counts, as in make.
 * Any other command gives nothing: another program or goal, an option such as `-C` (the files are
 * then not at the workspace root), a name that is not a boot test name, or no command.
 */
export const bootTestFilesOfCommand = (
  command: readonly string[] | undefined,
): string[] => {
  const [program, goal, ...variables] = command ?? [];
  if (program !== "make" || goal !== "boot") return [];
  if (!variables.every((word) => MAKE_VARIABLE.test(word))) return [];
  const test = variables.findLast((word) => word.startsWith(TEST_VARIABLE));
  if (test === undefined || test === TEST_VARIABLE) return [KERNEL_EXPECT];
  const name = asName(test.slice(TEST_VARIABLE.length));
  return name === undefined ? [] : [testOf(name), expectOf(name)];
};

/** The root boot steps of a direct command or the shell chain emitted by discovery. */
export const bootTestFilesOfRun = (command: readonly string[]): string[] => {
  const [shell, flag, script] = command;
  if (
    shell !== "sh" ||
    flag !== "-c" ||
    script === undefined ||
    command.length !== 3
  )
    return bootTestFilesOfCommand(command);
  // Keep a separator inside a quoted argument with that argument, including escaped quotes.
  const steps = script.match(/&&|(?:'[^']*'|\\'|[^'\\&]|&(?!&))+/gu) ?? [];
  return [
    ...new Set(
      steps.flatMap((step) =>
        bootTestFilesOfCommand(step.trim().split(/\s+/u)),
      ),
    ),
  ];
};

/** True when the files hold the real kernel's `src/kmain.c`, which plain `make boot` builds and boots. */
export const ownsKernelMain = (files: readonly string[]): boolean =>
  files.includes(KERNEL_MAIN);

/** The boot test for a root hardware source, host tool, or real kernel entry point. */
export const bootSourceTestPath = (file: string): string | undefined => {
  if (file === KERNEL_MAIN || file === KERNEL_TOOL) return KERNEL_EXPECT;
  const [, folder, stem, extension] = BOOT_SOURCE.exec(file) ?? [];
  if (folder === undefined || !BOOT_SOURCE_FOLDERS.includes(folder))
    return undefined;
  if (folder === "tools" && extension !== "c") return undefined;
  const name = asName(stem);
  return name === undefined ? undefined : testOf(name);
};

/** The boot test files one file implies. */
const impliedBy = (file: string): string[] => {
  const test = bootSourceTestPath(file);
  if (test !== undefined) return withBootExpects([test]);
  const expect = bootExpectPath(file);
  return expect === undefined ? [] : [expect];
};

/**
 * The boot test files of a leaf, as its files and its test command imply them: for each root
 * `arch/` or `drivers/` source or `tools/<n>.c` named for a boot test, `tests/boot_<n>.c` and
 * `tests/boot_<n>.expect`; for each boot test its expect file; for `src/kmain.c` and `tools/kernel.c` the real kernel's
 * expect file; and the files of the leaf's boot command. Unique, first seen first. The input is not
 * echoed: an input file is in the result only when another input or the command implies it. So a
 * leaf that lists its own boot files gets them back, and `[...files, ...impliedBootFiles(files)]`
 * can name a path twice: a caller that joins the two removes the duplicates.
 */
export const impliedBootFiles = (
  files: readonly string[],
  command?: readonly string[],
): string[] => {
  const implied = files.flatMap(impliedBy);
  return [...new Set([...implied, ...bootTestFilesOfCommand(command)])];
};

/** The ownership path shared by a boot test's default and named frame files. */
export const bootSideFileAnchor = (path: string): string | undefined => {
  const stem = BOOT_SIDE.exec(path)?.[1];
  if (stem === undefined) return undefined;
  return path.endsWith(".frame") ? `${stem}.frame` : path;
};

/** True for optional root boot inputs, including named frame files. */
export const isBootSideFile = (path: string): boolean =>
  bootSideFileAnchor(path) !== undefined;

/** The boot test's expect path, used to associate an existing optional input with its test. */
export const bootSideFileExpect = (path: string): string | undefined => {
  const stem = BOOT_SIDE.exec(path)?.[1];
  return stem === undefined ? undefined : `${stem}.expect`;
};

/** True for boot verification data that must stay out of generated commands. */
export const isBootTestData = (path: string): boolean => {
  const relative = path.replace(/^(?:\.\/)+/u, "");
  return isBootExpectFile(relative) || isBootSideFile(relative);
};

/** Implicit ownership of arguments and frames for tests a leaf names or implies. */
export const bootSideFiles = (
  files: readonly string[],
  command?: readonly string[],
): string[] => {
  const names = new Set(
    [...files, ...impliedBootFiles(files, command)].flatMap((file) => {
      const name = BOOT_EXPECT.exec(file)?.[1];
      return name === RESERVED ? [name] : (asName(name) ?? []);
    }),
  );
  return [...names].flatMap((name) => [
    `tests/boot_${name}.qemu`,
    `tests/boot_${name}.frame`,
  ]);
};

/** The runner's words before its last word `test`: `make -C k test` boots with `make -C k boot`. */
const bootWords = (runner: readonly string[]): string[] => {
  const cut = runner.lastIndexOf("test");
  return runner.slice(0, cut > 0 ? cut : 1);
};

/**
 * The test command for discovered tests that include kernel boot tests, or undefined when none does.
 * A boot test is not a goal of `make test`: it is run as `make boot TEST=<name>`, which boots the
 * kernel built with `tests/boot_<name>.c` in QEMU. The rule keys on the test file names, so it needs
 * no runner setting: `tests/boot_*.c` exists only in kernel workspaces, whose runner is `make test`.
 * Host tests found beside them still run as `make test` goals. With `kernelMain` (the leaf owns
 * `src/kmain.c`) a last step boots the real kernel with plain `make boot`, also when no test was
 * found. One command cannot name two boot tests, so several commands run in turn through `sh -c`,
 * stopping at the first failure; the names are limited to word characters and the other words are
 * quoted. Undefined when the runner is not make, or with neither a boot test nor `kernelMain`.
 */
export const bootRunnerCommand = (
  runner: readonly string[],
  tests: readonly string[],
  kernelMain = false,
): string[] | undefined => {
  if (runner[0] !== "make") return undefined;
  const found = tests.flatMap((test) => bootTestName(test) ?? []);
  const names = [...new Set(found)];
  if (names.length === 0 && !kernelMain) return undefined;
  const host = tests.filter(
    (test) => bootTestName(test) === undefined && !isBootTestData(test),
  );
  const boot = [...bootWords(runner), "boot"];
  const steps = [
    ...(host.length > 0 ? [[...runner, ...host]] : []),
    ...names.map((name) => [...boot, `TEST=${name}`]),
    ...(kernelMain ? [boot] : []),
  ];
  const [only] = steps;
  if (steps.length === 1 && only !== undefined) return only;
  return [
    "sh",
    "-c",
    steps.map((step) => step.map(quote).join(" ")).join(" && "),
  ];
};
