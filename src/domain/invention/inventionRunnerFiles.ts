/** The workspace-local Makefile include that points to the boot harness. */
export const BOOT_HARNESS_FILE = ".rea-boot.mk";

/**
 * Workspace-relative files `ia invent --runner` writes for the test runner itself (the project
 * file, the C `Makefile` and `tests/check.h`, `.gitignore`, and the kernel support files).
 * The unowned-file check treats them as workspace files.
 */
export const RUNNER_FILES: ReadonlySet<string> = new Set([
  "package.json",
  "pyproject.toml",
  "Makefile",
  "tests/check.h",
  ".gitignore",
  "arch/boot.S",
  "arch/linker.ld",
  "arch/io.h",
  "arch/qemu_exit.h",
  "arch/frame.h",
  "arch/mmio.h",
  BOOT_HARNESS_FILE,
]);

/** The pseudo-file the runner facts list for a kernel workspace: a Makefile with a `boot` target beside `arch/linker.ld`. */
export const KERNEL_MARKER = "Makefile:boot";
