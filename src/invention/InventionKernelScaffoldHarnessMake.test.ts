import { spawnSync } from "node:child_process";
import { mkdir, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { KERNEL_BOOT_RULES } from "./InventionKernelScaffoldBoot.js";

const haveMake =
  spawnSync("sh", ["-c", "make --version | grep -q 'GNU Make'"], {
    stdio: "ignore",
  }).status === 0;

const SIDE_FILES = [
  ["trace", "trace", "a trace file", "device_ready\n"],
  ["tests", "guest-tests", "a guest test list", "login\n"],
  ["dialog", "dialog", "a dialog file", "expect login:\n"],
  ["image", "image", "a guest image", "file /etc/motd motd.txt\n"],
  ["sweep", "sweep", "a sweep file", "smp 1 2\n"],
] as const;

const MAKEFILE = `BOOT_NAME := kernel
EXPECT := tests/boot_kernel.expect
SHOW_ERRORS := show_errors() { cat; }
.PHONY: kernel
kernel:
\t@echo kernel >>calls
\t@touch "$(KERNEL)"
${KERNEL_BOOT_RULES}`;

const HARNESS = `printf '%s\\n' "$@" >harness.argv
echo harness >>calls
while [ "$#" -gt 1 ]; do
  if [ "$1" = --keep-dir ]; then keep=$2; fi
  shift
done
if [ -f fail ]; then
  mkdir -p "$keep"
  echo report >"$keep/report.txt"
  echo "sweep failed: 1 of 2 variants: smp=2"
  exit 1
fi
`;

const workspace = async (files: Readonly<Record<string, string>> = {}) => {
  const directory = await createTestTempDirectory("rea-harness-make-");
  for (const [file, contents] of Object.entries({
    Makefile: MAKEFILE,
    "tests/boot_kernel.expect": "kernel ok\n",
    "harness.sh": HARNESS,
    "plain-qemu.sh": "echo plain >>calls\nexit 3\n",
    ...files,
  })) {
    const path = join(directory, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents);
  }
  return directory;
};

const boot = (cwd: string, reaBoot: string, ...args: string[]) =>
  spawnSync(
    "make",
    [
      "boot",
      `REA_BOOT=${reaBoot}`,
      "QEMU=sh ./plain-qemu.sh",
      "CC=fake-cc extra",
      ...args,
    ],
    { cwd, encoding: "utf8", timeout: 5000 },
  );

describe.skipIf(!haveMake)("kernel scaffold harness routing", () => {
  it.each(SIDE_FILES)(
    "requires REA_BOOT for a .%s side file",
    async (suffix, _flag, reason, contents) => {
      const dir = await workspace({
        [`tests/boot_kernel.${suffix}`]: contents,
      });
      const result = boot(dir, "");
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        `FAIL boot kernel: ${reason} needs the boot harness and REA_BOOT is empty`,
      );
      expect(await readdir(dir)).not.toContain("calls");
    },
  );

  it("passes each selected side file once and clears stale non-debug failure output", async () => {
    const files = Object.fromEntries(
      SIDE_FILES.map(([suffix, , , contents]) => [
        `tests/boot_kernel.${suffix}`,
        contents,
      ]),
    );
    const dir = await workspace({
      ...files,
      "build/failed_kernel/old.txt": "stale",
    });
    const result = boot(dir, "sh ./harness.sh");
    expect(result.status, result.stderr).toBe(0);
    const args = (await readFile(join(dir, "harness.argv"), "utf8"))
      .trimEnd()
      .split("\n");
    for (const [suffix, flag] of SIDE_FILES) {
      const index = args.indexOf(`--${flag}`);
      expect(index).toBeGreaterThan(-1);
      expect(args[index + 1]).toBe(`tests/boot_kernel.${suffix}`);
      expect(args.lastIndexOf(`--${flag}`)).toBe(index);
    }
    expect(args[args.indexOf("--image-cc") + 1]).toBe("fake-cc");
    expect(args[args.indexOf("--keep-dir") + 1]).toBe("build/failed_kernel");
    expect(args).not.toContain("--debug-log");
    expect(await readdir(join(dir, "build"))).toEqual([]);
    expect(await readFile(join(dir, "calls"), "utf8")).toBe(
      "kernel\nharness\n",
    );
  });

  it("retains a failed sweep report and prints a Makefile verdict", async () => {
    const dir = await workspace({
      "tests/boot_kernel.sweep": "smp 1 2\n",
      fail: "",
    });
    const result = boot(dir, "sh ./harness.sh");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(
      "FAIL boot kernel: sweep failed: 1 of 2 variants: smp=2",
    );
    expect(result.stderr).not.toContain("gave no verdict");
    expect(
      await readFile(join(dir, "build/failed_kernel/report.txt"), "utf8"),
    ).toBe("report\n");
    expect(await readFile(join(dir, "calls"), "utf8")).toBe(
      "kernel\nharness\n",
    );
  });

  it("fails on a missing harness executable and a dangling side file", async () => {
    const dir = await workspace({ "tests/boot_kernel.tests": "login\n" });
    const result = boot(dir, "./missing-boot-harness");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("./missing-boot-harness");
    expect(result.stderr).toContain(
      "the boot harness gave no verdict (exit status 127)",
    );
    expect(await readFile(join(dir, "calls"), "utf8")).toBe("kernel\n");
    await symlink("missing.dialog", join(dir, "tests/boot_kernel.dialog"));
    const invalid = boot(dir, "sh ./harness.sh");
    expect(invalid.status).not.toBe(0);
    expect(invalid.stderr).toContain(
      "tests/boot_kernel.dialog must be a readable regular file",
    );
    expect(await readFile(join(dir, "calls"), "utf8")).toBe("kernel\n");
  });
});
