import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { scaffoldInventionRunner } from "../../../src/invention/InventionRunnerScaffold.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const haveTools = ["cc", "make"].every(
  (tool) => spawnSync(tool, ["--version"], { stdio: "ignore" }).status === 0,
);

const run = (cwd: string, ...args: string[]) =>
  spawnSync("make", ["test", ...args], { cwd, encoding: "utf8" });

describe.skipIf(!haveTools)(
  "C workspace (skipped without cc and make on PATH)",
  () => {
    const setup = async (check: string) => {
      const workspace = await createTestTempDirectory("rea-c-ws-");
      expect((await scaffoldInventionRunner(workspace, "c", "op")).ok).toBe(
        true,
      );
      await mkdir(join(workspace, "src"), { recursive: true });
      await writeFile(
        join(workspace, "src/add.h"),
        "#ifndef ADD_H\n#define ADD_H\nint add(int a, int b);\n#endif\n",
      );
      await writeFile(
        join(workspace, "src/add.c"),
        '#include "add.h"\nint add(int a, int b) { return a + b; }\n',
      );
      await writeFile(
        join(workspace, "tests/test_add.c"),
        `#include "check.h"\n#include "add.h"\nint main(void) {\n  ${check}\n  return 0;\n}\n`,
      );
      return workspace;
    };

    it("runs every test, then one focused test, and passes", async () => {
      const workspace = await setup("CHECK(add(2, 3) == 5);");
      const all = run(workspace);
      expect(all.status, all.stderr).toBe(0);
      const focused = run(workspace, "TESTS=tests/test_add.c");
      expect(focused.status, focused.stderr).toBe(0);
      expect(focused.stdout).toContain("tests/test_add.c");
    });

    it("runs a test given as a goal alone, and an unrelated broken source does not fail it", async () => {
      const workspace = await setup("CHECK(add(2, 3) == 5);");
      await writeFile(join(workspace, "src/wip.c"), "int broken( {\n");
      await writeFile(
        join(workspace, "tests/test_wip.c"),
        '#include "check.h"\nint wip(void);\nint main(void) { CHECK(wip() == 1); return 0; }\n',
      );
      const focused = run(workspace, "tests/test_add.c");
      expect(focused.status, focused.stderr).toBe(0);
      expect(focused.stdout).toContain("== tests/test_add.c");
      expect(focused.stdout).not.toContain("test_wip");
      const all = run(workspace);
      expect(all.status).not.toBe(0);
      expect(all.stderr).toContain("src/wip.c");
    });

    it("exits non-zero and names file:line when a check fails", async () => {
      const workspace = await setup("CHECK(add(2, 3) == 6);");
      const failed = run(workspace);
      expect(failed.status).not.toBe(0);
      expect(failed.stderr).toContain(
        "test_add.c:4: CHECK(add(2, 3) == 6) failed",
      );
    });
  },
);
