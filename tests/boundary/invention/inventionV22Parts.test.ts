import { spawnSync } from "node:child_process";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { scaffoldInventionRunner } from "../../../src/invention/InventionRunnerScaffold.js";
import {
  COM1_SOURCE,
  EXIT_OK,
  haveKernelTools,
  kernelWorkspace,
  kmainSource,
  make,
  writeBootTest,
} from "../../fixtures/inventionKernelFixture.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const haveCTools = ["cc", "make"].every(
  (tool) => spawnSync(tool, ["--version"], { stdio: "ignore" }).status === 0,
);

/** A header: an include guard around one declaration. */
const header = (guard: string, declaration: string): string =>
  `#ifndef ${guard}\n#define ${guard}\n${declaration}\n#endif\n`;

/** Write files below a folder, making their folders first. */
const put = async (
  root: string,
  files: Readonly<Record<string, string>>,
): Promise<void> => {
  for (const [path, body] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), body);
  }
};

/** Scaffold a workspace of the runner in a folder; the folder is made when it is missing. */
const scaffold = async (
  folder: string,
  runner: "c" | "kernel",
): Promise<void> => {
  const written = await scaffoldInventionRunner(folder, runner, "op");
  expect(written.ok).toBe(true);
};

const ADD_H = header("ADD_H", "int add(int a, int b);");
const ADD_C = '#include "add.h"\nint add(int a, int b) { return a + b; }\n';
/** A test of the parent: it reaches the header of the part by a path relative to tests/. */
const TEST_ADD_C = `#include "check.h"
#include "../part/src/add.h"
int main(void) {
  CHECK(add(2, 3) == 5);
  return 0;
}
`;

/** The src files of a module util whose one function, `<prefix>_util`, returns the value. */
const utilOf = (prefix: string, value: number): Record<string, string> => ({
  "src/util.h": header(
    `${prefix.toUpperCase()}_UTIL_H`,
    `int ${prefix}_util(void);`,
  ),
  "src/util.c": `#include "util.h"\nint ${prefix}_util(void) { return ${value}; }\n`,
});

/** Calls the util of the parent, of the part `one` and of the part `libs/two`: three files named util.c. */
const TEST_UTIL_C = `#include "check.h"
#include "util.h"
#include "../one/src/util.h"
#include "../libs/two/src/util.h"
int main(void) {
  CHECK(own_util() == 3);
  CHECK(one_util() == 1);
  CHECK(two_util() == 2);
  return 0;
}
`;

describe.skipIf(!haveCTools)(
  "C workspace with parts (skipped without cc and make on PATH)",
  () => {
    /** A scaffolded C parent and, in the folder part, a scaffolded C part with src/add.c and src/add.h. */
    const parentWithPart = async (): Promise<string> => {
      const workspace = await createTestTempDirectory("rea-v22-parts-");
      await scaffold(workspace, "c");
      await scaffold(join(workspace, "part"), "c");
      await put(workspace, {
        "part/src/add.h": ADD_H,
        "part/src/add.c": ADD_C,
        "tests/test_add.c": TEST_ADD_C,
      });
      return workspace;
    };

    it("links the source of a part into a parent test that includes its header by relative path", async () => {
      const workspace = await parentWithPart();
      const tested = make(workspace, "test");
      expect(tested.status, tested.stderr).toBe(0);
      expect(tested.stdout).toContain("== tests/test_add.c");
    }, 60_000);

    it("keeps apart the util.c of the parent, of a part and of a part two folders down", async () => {
      const workspace = await createTestTempDirectory("rea-v22-parts-");
      for (const folder of ["", "one", "libs/two"])
        await scaffold(join(workspace, folder), "c");
      await put(workspace, utilOf("own", 3));
      await put(workspace, { "tests/test_util.c": TEST_UTIL_C });
      await put(join(workspace, "one"), utilOf("one", 1));
      await put(join(workspace, "libs/two"), utilOf("two", 2));
      const tested = make(workspace, "test");
      expect(tested.status, tested.stderr).toBe(0);
    }, 60_000);

    it("fails the link once the Makefile of the part is removed", async () => {
      const workspace = await parentWithPart();
      const before = make(workspace, "test");
      expect(before.status, before.stderr).toBe(0);
      await unlink(join(workspace, "part/Makefile"));
      const after = make(workspace, "test");
      expect(after.status).not.toBe(0);
      // The run reached the test and failed there: nothing defines add any more.
      expect(after.stdout).toContain("== tests/test_add.c");
      expect(after.stderr).toContain("add");
    }, 60_000);
  },
);

const SUM_H = header("PART_SUM_H", "int part_sum(int a, int b);");
const SUM_C =
  '#include "sum.h"\nint part_sum(int a, int b) { return a + b; }\n';
const TWICE_H = header("PART_TWICE_H", "int part_twice(int x);");
/** Hardware-side code of the part: it takes a header of the part's src folder by its bare name. */
const TWICE_C = `#include "twice.h"
#include "sum.h"
#include "scale.h"
int part_twice(int x) { return driver_scale(part_sum(x, x)); }
`;
const SCALE_H = header("PART_SCALE_H", "int driver_scale(int x);");
const SCALE_C =
  '#include "scale.h"\nint driver_scale(int x) { return x * 2; }\n';
/** A header of the same name in the parent's src folder: the part's own must come first on the include path. */
const DECOY_SUM_H =
  '#error "the sum.h of the parent was taken, not the one of the part"\n';
/** A boot test of the parent: it calls one function of the part's src folder and one of its arch folder. */
const BOOT_PARTS_C = `${COM1_SOURCE}#include "../part/src/sum.h"
#include "../part/arch/twice.h"
void kmain(void) {
  serial_init();
  if (part_sum(2, 3) == 5 && part_twice(4) == 16) puts_com1("parts ok\\n");
  qemu_exit(0);
}
`;

describe.skipIf(!haveKernelTools)(
  "kernel workspace with a part (skipped without make, cc -m32, ld, ar, awk, timeout and qemu-system-i386 on PATH)",
  () => {
    it("boots with a part's src, arch and driver code and fails to link without the part", async () => {
      const main = kmainSource("kernel ok", EXIT_OK);
      const workspace = await kernelWorkspace(main);
      await scaffold(join(workspace, "part"), "kernel");
      await put(workspace, {
        "part/src/sum.h": SUM_H,
        "part/src/sum.c": SUM_C,
        "part/arch/twice.h": TWICE_H,
        "part/arch/twice.c": TWICE_C,
        "part/drivers/scale.h": SCALE_H,
        "part/drivers/scale.c": SCALE_C,
        "src/sum.h": DECOY_SUM_H,
      });
      await writeBootTest(workspace, "parts", {
        main: BOOT_PARTS_C,
        expect: "parts ok\n",
      });
      const booted = make(workspace, "boot", "TEST=parts");
      expect(booted.status, booted.stderr).toBe(0);
      await unlink(join(workspace, "part/Makefile"));
      const broken = make(workspace, "boot", "TEST=parts");
      expect(broken.status).not.toBe(0);
      expect(broken.stderr).toContain(
        "FAIL boot parts: the kernel does not link",
      );
    }, 60_000);
  },
);
