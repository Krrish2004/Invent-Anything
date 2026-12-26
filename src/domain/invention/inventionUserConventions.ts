const HEADING = "## User space conventions";

// A word may not touch a letter on either side, nor a digit after it: `user_mode` and `Shells` count, `nutshell`, `shellcode` and `ring 30` do not.
const USER_SPACE =
  /(?<!\p{L})(?:user[-_\s]*(?:mode|space|land)|system[-_\s]+calls?|syscalls?|libc|c[-_\s]+(?:standard[-_\s]+)?librar(?:y|ies)|shells?|init[-_\s]+process(?:es)?|ring[-_\s]*3)(?![\p{L}\p{N}])/iu;

/** What user space is read from: the name of the invention and its root goal. */
interface UserSpaceGoal {
  readonly name: string;
  readonly goal: string;
}

/**
 * True when an invention reads as one with user space: its name or its root goal holds, as whole
 * words in any letter case, user mode, user space, userland, a system call, a syscall, libc, a C
 * library, a shell, an init process or ring 3. Each text is read alone, so words split between the
 * two do not count.
 */
export const userSpaceGoal = (goal: UserSpaceGoal): boolean =>
  USER_SPACE.test(goal.name) || USER_SPACE.test(goal.goal);

/** The body of an example `tests/boot_<name>.tests`: the names the test runner of that boot test must report. */
export const USER_TESTS_EXAMPLE =
  "# every name must report with a line TEST <name> ok\nwrite.stdout\ngetpid\nheap.reuse\n";

/** The body of an example `tests/boot_<name>.dialog`: a shell shows its prompt, runs one command and leaves. */
export const USER_DIALOG_EXAMPLE =
  "# the sent line has three spaces, the output one: the echoed line cannot match\nexpect $\nsend echo two   words\nexpect two words\nexpect $\nsend exit\n";

const PLAN_INTRO =
  "The name or the goal of this invention names user space, so this kernel workspace also builds user programs and tests them on its own kernel. These rules add to the kernel conventions; ignore this section if the invention has no user mode.";
const BUILDER_INTRO =
  "This kernel workspace also builds user programs and tests them on its own kernel. These rules apply when this node is part of user space, of the system calls or of their tests.";

const SKELETON_RULE =
  "Plan a walking skeleton first: the fewest leaves with which the kernel boots, runs one kernel thread and starts one user process that prints a line and exits, proved by one boot test. Then widen it with leaves of their own: more system calls, the C library, more programs, a shell.";
const ABI_RULE =
  "The system call numbers and the calling convention (how a program enters the kernel, and where the number, the arguments, the result and an error travel) live in one header in `src/` that one kernel leaf owns. The kernel and every wrapper include it, every leaf that uses it lists that leaf in depends_on, and no other file writes a system call number.";
const ABI_BUILDER_RULE =
  "The system call numbers and the calling convention live in one header in `src/` that one leaf owns: include it, and write a system call number in no other file.";
const LIBC_RULE =
  "Pure C library code (strings, formatting, the allocator over a callback that gets memory) lives in `src/` and has host tests, like every `src/` module. A host test links it with the libc of the host, so apart from `memcpy`, `memmove`, `memset` and `memcmp` it defines no name that libc has: give it names of its own (`fmt_vsnprintf`, `heap_alloc`) and keep the standard names (`printf`, `malloc`) as thin wrappers in `user/`.";
const WRAPPER_RULE =
  "Every system call wrapper has a guest test: a test that runs in user mode on the real kernel and reports with a `TEST` line.";
const LAYOUT_RULE =
  "User programs live in `user/`, each file owned by one leaf: `user/crt0.S` is the entry of every program (it calls `main` and ends the process with its result), `user/user.ld` links every program and fixes the address it is loaded at, and the system call wrappers, the standard names of the C library and each program `user/<name>.c` are files there. Keep `user/` flat, name its files with letters, digits and `_`, use no stem that a file in `arch/` or `drivers/` has (the two would share one boot test), and give no header there the name of a header in `src/`: a program is compiled with `-Iuser -Isrc` and never linked with the kernel.";
const IMAGE_RULE =
  "A guest image is described by a manifest, `tests/boot_<name>.image`: a line `program <guest path> <source> ...` compiles and links the sources into one static program (name `user/crt0.S` and every other `user/` and `src/` file it needs, as in `program /init user/crt0.S user/init.c user/syscall.c src/fmt.c`; there is no library to link), and a line `file <guest path> <workspace path>` puts a file into the image as it is. A guest path starts with `/`. `ia invention-image` builds the image from the manifest before the boot, as a cpio archive in the newc format; `make boot` runs it, so no leaf plans a build script. The default compiler flags are those of the 32-bit kernel, and a `cflags` line replaces them.";
const BOOT_TEST_RULE =
  'A test of user space is a boot test whose `tests/boot_<name>.c` holds only the line `#include "../src/kmain.c"`, so the real kernel runs with the image, the expect file, the test list and the dialog of that test. Its leaf lists `tests/boot_<name>.c`, `tests/boot_<name>.expect` (at least one line that the kernel itself prints), `tests/boot_<name>.image` and `tests/boot_<name>.tests` or `tests/boot_<name>.dialog` in its files, beside the `user/` files it owns, and has the test_command `["make","boot","TEST=<name>"]`. A program `user/<name>.c` is tested by the boot test of its name.';
const FIRST_PROCESS_RULE =
  "`src/kmain.c` starts one fixed program of the image as the first user process (for example `/init`, which is the name `init` in the archive) and ends the run when that process exits: with `qemu_exit(0)` for the exit code 0, with a failure code otherwise. So each test puts its own first program at that path.";
const ORDER_RULE =
  "The leaf of `src/kmain.c` is the last leaf of the kernel, not of the tree: the leaves of user programs come after it and list it in depends_on, because their boot tests include it.";
const PROTOCOL_RULE =
  "In a test with a test list the first user process is a test runner. It runs each test (functions of its own at first, programs of the image once the kernel can start a program and wait for it), prints one whole line per test on the serial port, `TEST <name> ok` or `TEST <name> FAIL <text>`, and then exits, which ends the run through `qemu_exit`. A name is 1 to 64 letters, digits, `.`, `_` and `-`, and reports once. No other serial line starts with `TEST ` or `EXIT `.";
const EXIT_LINE_RULE =
  "The third line of that protocol, `EXIT <code>` (0 to 255), is for a machine without the debug-exit device and is read only when the harness is told to: in this workspace a run ends through `qemu_exit`.";
const LIST_RULE =
  "`tests/boot_<name>.tests` lists the names that must report, one per line, and `#` starts a comment line. The run fails when a listed test fails or never reports, when a test reports that the list does not name, and when a name reports twice.";
const DIALOG_RULE =
  "A shell is tested by a dialog, `tests/boot_<name>.dialog`: expect the prompt, send a command, expect its output. `expect <text>` waits until the text appears in the serial output after the step before, `send <text>` writes the text and a newline to the serial input, and `send-hex <bytes>` writes bytes from 00 to 7f given as pairs of hex digits (`send-hex 03` is Ctrl-C); `#` starts a comment line, the first step is an expect, and spaces at the end of a text count. The run fails at the first text that never appears. A console that echoes its input prints the sent line too, so expect a text that only the output holds, and let the last command end the run (the shell exits and the kernel calls `qemu_exit(0)`).";
const MODULE_RULE =
  "The kernel loads the image as a multiboot module: QEMU gets it as the initrd and passes it as the first module (`mods_count` at offset 20 and `mods_addr` at offset 24 of the multiboot information, valid when bit 3 of its flags is set). Finding the module is `arch/` code; reading the archive and the program files is pure code in `src/` with host tests.";
const MODULE_FACTS_RULE =
  "The image is the first multiboot module. In the multiboot information, bit 3 of the flags at offset 0 says that `mods_count` (offset 20) and `mods_addr` (offset 24) are valid; a module entry has 16 bytes, with `mod_start` at offset 0 and `mod_end` at offset 4, both physical addresses. Keep that memory out of the page frame allocator.";
const ARCHIVE_RULE =
  "The image is a cpio archive in the newc format. A record is a header of 110 ASCII characters (`070701`, then thirteen fields of 8 hex digits: the second is the mode, the seventh the file size and the twelfth the name size, which counts the NUL after the name), then the name, then the data; after the name and after the data, NUL bytes pad to a multiple of 4 from the start of the archive. Names have no leading `/`, a record whose mode has the octal bit `040000` is a folder with no data, and the record named `TRAILER!!!` ends the archive.";
const RUN_RULE =
  "Run a test of user space with `make boot TEST=<name>`: it builds the image from the manifest, boots the real kernel with it, checks the expect file, the test list and the dialog, and prints one line per guest test before the report of a failed run. A program that does not compile is named with its manifest line.";

const PLAN_RULES: readonly string[] = [
  SKELETON_RULE,
  ABI_RULE,
  LIBC_RULE,
  WRAPPER_RULE,
  LAYOUT_RULE,
  IMAGE_RULE,
  BOOT_TEST_RULE,
  FIRST_PROCESS_RULE,
  ORDER_RULE,
  PROTOCOL_RULE,
  LIST_RULE,
  DIALOG_RULE,
  MODULE_RULE,
];

const BUILDER_RULES: readonly string[] = [
  ABI_BUILDER_RULE,
  LIBC_RULE,
  WRAPPER_RULE,
  LAYOUT_RULE,
  IMAGE_RULE,
  BOOT_TEST_RULE,
  FIRST_PROCESS_RULE,
  PROTOCOL_RULE,
  EXIT_LINE_RULE,
  LIST_RULE,
  DIALOG_RULE,
  MODULE_FACTS_RULE,
  ARCHIVE_RULE,
  RUN_RULE,
];

const section = (intro: string, rules: readonly string[]): string =>
  [HEADING, "", intro, ...rules.map((rule) => `- ${rule}`)].join("\n");

/** A label, then a file body in a fenced block; the body ends with its own newline. */
const block = (label: string, body: string): string =>
  `${label}\n\n\`\`\`\n${body}\`\`\``;

/**
 * The section `## User space conventions` of a planning brief, for a kernel workspace whose goal
 * `userSpaceGoal` accepts: the walking skeleton, the one header of the system calls, where pure C
 * library code and user programs go, the image manifest, what a test of user space is, the leaf
 * order, the guest test lines and their list, the dialog of a shell test and how the image reaches
 * the kernel. One rule per line.
 */
export const USER_PLAN_CONVENTIONS = section(PLAN_INTRO, PLAN_RULES);

/**
 * The section `## User space conventions` of a builder brief: the file rules of the planner text,
 * the three guest protocol lines, the three dialog steps, the layout of the multiboot module and of
 * the archive, how to run a test, and one example each of a test list and a dialog file.
 */
export const userBuilderConventions = (): string =>
  [
    section(BUILDER_INTRO, BUILDER_RULES),
    block("Example `tests/boot_<name>.tests`:", USER_TESTS_EXAMPLE),
    block("Example `tests/boot_<name>.dialog`:", USER_DIALOG_EXAMPLE),
  ].join("\n\n");
