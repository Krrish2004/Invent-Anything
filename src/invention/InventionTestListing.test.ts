import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { listInventionBootInputs } from "./InventionBootInputListing.js";
import { listInventionTests } from "./InventionTestListing.js";

const plant = async (workspace: string, paths: readonly string[]) => {
  for (const path of paths) {
    await mkdir(dirname(join(workspace, path)), { recursive: true });
    await writeFile(join(workspace, path), "x", "utf8");
  }
};

const tests = async (workspace: string): Promise<readonly string[]> => {
  const result = await listInventionTests(workspace, "op");
  if (!result.ok) throw result.error;
  return result.value;
};

describe("listInventionTests", () => {
  it("lists live boot inputs even if Git ignores them", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    execFileSync("git", ["init", "-q"], { cwd: workspace });
    await writeFile(join(workspace, ".gitignore"), "*.frame\n*.qemu\n");
    await expect(listInventionBootInputs(workspace, "op")).resolves.toEqual({
      ok: true,
      value: [],
    });
    await plant(workspace, [
      "tests/boot_gpu.c",
      "tests/boot_gpu.expect",
      "tests/boot_gpu.trace",
      "tests/boot_gpu.qemu",
      "tests/boot_gpu.after-init.frame",
      "part/tests/boot_gpu.qemu",
    ]);
    await expect(listInventionBootInputs(workspace, "op")).resolves.toEqual({
      ok: true,
      value: [
        "tests/boot_gpu.after-init.frame",
        "tests/boot_gpu.qemu",
        "tests/boot_gpu.trace",
      ],
    });
  });

  it("lists root boot test source files and skips their side files", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await plant(workspace, [
      "tests/boot_gpu.c",
      "tests/boot_gpu.expect",
      "tests/boot_gpu.qemu",
      "tests/boot_gpu.after-init.frame",
      "part/tests/boot_gpu.c",
    ]);
    expect(await tests(workspace)).toEqual(["tests/boot_gpu.c"]);
  });

  it("walks a plain directory, skipping vendored and generated folders", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await plant(workspace, [
      "src/b.test.ts",
      "src/a.test.ts",
      "src/a.ts",
      "tests/c.ts",
      "test/c.js",
      "node_modules/x/y.test.ts",
      "dist/z.test.ts",
      ".ia/w.test.ts",
    ]);
    expect(await tests(workspace)).toEqual([
      "src/a.test.ts",
      "src/b.test.ts",
      "test/c.js",
    ]);
  });

  it("uses git, honouring ignore rules and untracked files", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    execFileSync("git", ["init", "-q"], { cwd: workspace });
    await plant(workspace, [
      ".gitignore",
      "src/a.test.ts",
      "src/ignored.test.ts",
      "src/a.ts",
    ]);
    await writeFile(join(workspace, ".gitignore"), "ignored.test.ts\n", "utf8");
    expect(await tests(workspace)).toEqual(["src/a.test.ts"]);
  });

  it("refuses a missing workspace", async () => {
    const result = await listInventionTests("/no/such/dir-ia", "op");
    expect(result.ok).toBe(false);
  });
});
