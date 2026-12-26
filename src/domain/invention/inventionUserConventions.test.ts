import { describe, expect, it } from "vitest";

import {
  BOOT_DIALOG_START,
  dialogResult,
  feedBootDialog,
  parseBootDialog,
} from "./inventionBootDialog.js";
import {
  GUEST_RUN_START,
  feedGuestRun,
  guestRunReport,
  parseGuestTests,
} from "./inventionGuestRun.js";
import {
  USER_DIALOG_EXAMPLE,
  USER_PLAN_CONVENTIONS,
  USER_TESTS_EXAMPLE,
  userBuilderConventions,
  userSpaceGoal,
} from "./inventionUserConventions.js";

const HEADING = "## User space conventions\n\n";
const BUILDER = userBuilderConventions();

const reads = (goal: string, name = "x"): boolean =>
  userSpaceGoal({ name, goal });

const bulletsOf = (text: string): string[] =>
  text.split("\n").filter((line) => line.startsWith("- "));

/** The file rules and the two protocols, which planner and builder read in the same words. */
const SHARED = [
  "Pure C library code (strings, formatting, the allocator over a callback that gets memory) lives in `src/` and has host tests",
  "it defines no name that libc has",
  "Every system call wrapper has a guest test",
  "`user/crt0.S` is the entry of every program",
  "`user/user.ld` links every program",
  "a program is compiled with `-Iuser -Isrc` and never linked with the kernel",
  "`tests/boot_<name>.image`",
  "`program <guest path> <source> ...`",
  "`file <guest path> <workspace path>`",
  "`ia invention-image` builds the image from the manifest before the boot",
  'holds only the line `#include "../src/kmain.c"`',
  'the test_command `["make","boot","TEST=<name>"]`',
  "A program `user/<name>.c` is tested by the boot test of its name",
  "`src/kmain.c` starts one fixed program of the image as the first user process",
  "`TEST <name> ok` or `TEST <name> FAIL <text>`",
  "A name is 1 to 64 letters, digits, `.`, `_` and `-`, and reports once",
  "No other serial line starts with `TEST ` or `EXIT `",
  "`tests/boot_<name>.tests` lists the names that must report",
  "A shell is tested by a dialog, `tests/boot_<name>.dialog`",
  "`expect <text>`",
  "`send <text>`",
  "`send-hex <bytes>`",
  "expect a text that only the output holds",
];

describe("userSpaceGoal", () => {
  it("reads user space from whole words of the goal, in any letter case", () => {
    for (const goal of [
      "A kernel with user mode and two processes",
      "Run programs in User Space",
      "a userspace runtime for the kernel",
      "kernel, userland and a file system",
      "Add a system call for write",
      "a table of System Calls",
      "the syscall layer",
      "twelve SYSCALLS and their wrappers",
      "a small libc for the kernel",
      "A C library with printf",
      "the C standard library, freestanding",
      "an interactive shell on the serial port",
      "two shells and a pipe",
      "start an init process from the image",
      "drop to ring 3 and come back",
      "ring-3 tasks with their own page tables",
      "user-mode tasks",
    ])
      expect(reads(goal), goal).toBe(true);
  });

  it("reads it from the name too", () => {
    expect(reads("boots and prints a banner", "tiny_shell")).toBe(true);
    expect(reads("an operating system", "os-with-libc")).toBe(true);
    expect(reads("an operating system", "user_mode_kernel")).toBe(true);
    expect(reads("an operating system", "ring3")).toBe(true);
  });

  it("does not match inside a longer word, or for another goal", () => {
    for (const goal of [
      "marshall the arguments of a call",
      "a kernel in a nutshell",
      "a shellcode loader",
      "print the string 3 times",
      "a ring 30 entries long",
      "a superuser model",
      "a Basic library of drivers",
      "a C++ library for the host",
      "link against glibc",
      "boot a kernel and print its memory map",
      "count lines",
    ])
      expect(reads(goal), goal).toBe(false);
  });

  it("does not join the name and the goal into one phrase", () => {
    expect(reads("mode switches of the display", "user")).toBe(false);
    expect(reads("calls into the firmware", "system")).toBe(false);
    expect(reads("3 levels of page tables", "ring")).toBe(false);
  });
});

describe("USER_PLAN_CONVENTIONS", () => {
  const text = USER_PLAN_CONVENTIONS;

  it("is one section of bullets under its heading, one rule per line", () => {
    expect(text.startsWith(`${HEADING}The name or the goal`)).toBe(true);
    expect(text).not.toContain("\n\n- ");
    expect(bulletsOf(text)).toHaveLength(13);
    expect(text.split("\n")).toHaveLength(16);
    expect(text).toContain("ignore this section if the invention has no");
  });

  it("asks for a walking skeleton first, then for leaves that widen it", () => {
    const [first] = bulletsOf(text);
    expect(first).toContain("Plan a walking skeleton first");
    expect(first).toContain(
      "boots, runs one kernel thread and starts one user process that prints a line and exits",
    );
    expect(first).toContain("Then widen it with leaves of their own");
  });

  it("gives the system call numbers one header and one owner", () => {
    for (const phrase of [
      "The system call numbers and the calling convention",
      "live in one header in `src/` that one kernel leaf owns",
      "every leaf that uses it lists that leaf in depends_on",
      "no other file writes a system call number",
    ])
      expect(text, phrase).toContain(phrase);
  });

  it("puts the leaf of the real kernel before the leaves of user programs", () => {
    expect(text).toContain(
      "The leaf of `src/kmain.c` is the last leaf of the kernel, not of the tree",
    );
    expect(text).toContain("list it in depends_on");
  });

  it("says how the image reaches the kernel", () => {
    expect(text).toContain("The kernel loads the image as a multiboot module");
    expect(text).toContain("`mods_count` at offset 20");
    expect(text).toContain("`mods_addr` at offset 24");
  });

  it("states the file rules and the two protocols", () => {
    for (const phrase of SHARED) expect(text, phrase).toContain(phrase);
  });

  it("stays short enough for one brief section, with no path of this machine", () => {
    expect(text.length).toBeGreaterThan(4500);
    expect(text.length).toBeLessThan(6500);
    expect(text).not.toMatch(/(?:^|[\s"`])\/(?:home|usr|tmp)\//u);
  });
});

describe("userBuilderConventions", () => {
  it("is the heading, the bullets and two example files in fenced blocks", () => {
    const start = `${HEADING}This kernel workspace also builds user programs`;
    expect(BUILDER.startsWith(start)).toBe(true);
    expect(bulletsOf(BUILDER)).toHaveLength(14);
    expect(
      BUILDER.endsWith(
        `\n\nExample \`tests/boot_<name>.tests\`:\n\n\`\`\`\n${USER_TESTS_EXAMPLE}\`\`\`\n\nExample \`tests/boot_<name>.dialog\`:\n\n\`\`\`\n${USER_DIALOG_EXAMPLE}\`\`\``,
      ),
    ).toBe(true);
    expect(BUILDER.length).toBeLessThan(7500);
  });

  it("repeats the planner's file rules and protocols", () => {
    for (const phrase of SHARED) expect(BUILDER, phrase).toContain(phrase);
    const planned = bulletsOf(USER_PLAN_CONVENTIONS);
    const same = bulletsOf(BUILDER).filter((line) => planned.includes(line));
    expect(same).toHaveLength(9);
  });

  it("names the three guest protocol lines and the three dialog steps", () => {
    for (const phrase of [
      "`TEST <name> ok`",
      "`TEST <name> FAIL <text>`",
      "`EXIT <code>` (0 to 255)",
      "`expect <text>` waits until the text appears in the serial output after the step before",
      "`send <text>` writes the text and a newline to the serial input",
      "`send-hex <bytes>` writes bytes from 00 to 7f given as pairs of hex digits (`send-hex 03` is Ctrl-C)",
    ])
      expect(BUILDER, phrase).toContain(phrase);
  });

  it("gives the layout of the module and of the archive, and how to run a test", () => {
    for (const phrase of [
      "a module entry has 16 bytes, with `mod_start` at offset 0 and `mod_end` at offset 4",
      "Keep that memory out of the page frame allocator",
      "a cpio archive in the newc format",
      "a header of 110 ASCII characters (`070701`, then thirteen fields of 8 hex digits",
      "the record named `TRAILER!!!` ends the archive",
      "Run a test of user space with `make boot TEST=<name>`",
      "include it, and write a system call number in no other file",
    ])
      expect(BUILDER, phrase).toContain(phrase);
    expect(BUILDER).not.toContain("walking skeleton");
  });
});

describe("the examples of the builder text", () => {
  it("gives a test list that the list parser takes and a passing run satisfies", () => {
    const names = parseGuestTests(USER_TESTS_EXAMPLE, "boot_x.tests");
    if (!names.ok) throw new Error(names.error);
    expect(names.value).toEqual(["write.stdout", "getpid", "heap.reuse"]);
    const serial = names.value.map((name) => `TEST ${name} ok\n`).join("");
    const state = feedGuestRun(GUEST_RUN_START, `boot\n${serial}`);
    expect(guestRunReport(state, names.value).passed).toBe(true);
  });

  it("gives a dialog that the dialog parser takes and a shell satisfies", () => {
    const steps = parseBootDialog(USER_DIALOG_EXAMPLE, "boot_x.dialog");
    if (!steps.ok) throw new Error(steps.error);
    expect(steps.value.map((step) => step.kind)).toEqual([
      "expect",
      "send",
      "expect",
      "expect",
      "send",
    ]);
    const prompt = feedBootDialog(steps.value, BOOT_DIALOG_START, "boot\n$ ");
    expect(prompt.send).toEqual(["echo two   words\n"]);
    // The console echoes the sent line, then the command prints its output and the shell prompts again.
    const output = "echo two   words\r\ntwo words\r\n$ ";
    const answer = feedBootDialog(steps.value, prompt.state, output);
    expect(answer.send).toEqual(["exit\n"]);
    const result = dialogResult(steps.value, answer.state, "boot_x.dialog");
    expect(result.ok).toBe(true);
  });

  it("does not let the echoed line alone satisfy the dialog", () => {
    const steps = parseBootDialog(USER_DIALOG_EXAMPLE, "boot_x.dialog");
    if (!steps.ok) throw new Error(steps.error);
    const prompt = feedBootDialog(steps.value, BOOT_DIALOG_START, "$ ");
    const echoed = "echo two   words\r\n";
    const echo = feedBootDialog(steps.value, prompt.state, echoed);
    expect(echo.send).toEqual([]);
    const result = dialogResult(steps.value, echo.state, "boot_x.dialog");
    expect(result.ok).toBe(false);
  });
});
