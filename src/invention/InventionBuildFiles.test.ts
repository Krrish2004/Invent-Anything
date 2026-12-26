import { createHash } from "node:crypto";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import {
  countNonBlankLines,
  measureInventionFiles,
} from "./InventionBuildFiles.js";

const refusal = async (workspace: string, paths: string[]): Promise<string> => {
  const result = await measureInventionFiles(workspace, paths, "op");
  if (result.ok) throw new Error("expected a refusal");
  expect(result.error._tag).toBe("AnalysisInputError");
  return result.error.userMessage ?? "";
};

describe("countNonBlankLines", () => {
  it("counts only lines with a non-whitespace character", () => {
    expect(countNonBlankLines("")).toBe(0);
    expect(countNonBlankLines("a\n\n  \t\nb")).toBe(2);
    expect(countNonBlankLines("a\r\n\r\nb\r\n")).toBe(2);
    expect(countNonBlankLines("one line, no newline")).toBe(1);
  });
});

describe("measureInventionFiles", () => {
  it("measures a file to a known digest and count", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const body = "x\n\ny\n";
    await mkdir(join(dir, "a"));
    await writeFile(join(dir, "a", "x.ts"), body);
    const result = await measureInventionFiles(dir, ["./a/../a/x.ts"], "op");
    expect(result).toEqual({
      ok: true,
      value: [
        {
          path: "a/x.ts",
          sha256: createHash("sha256").update(body).digest("hex"),
          loc: 2,
        },
      ],
    });
  });

  it("accepts an empty list", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    expect(await measureInventionFiles(dir, [], "op")).toEqual({
      ok: true,
      value: [],
    });
  });

  it("refuses a missing file", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    expect(await refusal(dir, ["nope.ts"])).toContain("nope.ts");
  });

  it("refuses a directory", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await mkdir(join(dir, "d"));
    expect(await refusal(dir, ["d"])).toContain("regular file");
  });

  it("refuses a path outside the workspace", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const inner = join(dir, "inner");
    await mkdir(inner);
    await writeFile(join(dir, "outside.ts"), "x");
    expect(await refusal(inner, ["../outside.ts"])).toContain("outside");
  });

  it("refuses a symlink that leaves the workspace", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const other = await createTestTempDirectory("rea-invention-");
    await writeFile(join(other, "secret.ts"), "x");
    await symlink(join(other, "secret.ts"), join(dir, "link.ts"));
    expect(await refusal(dir, ["link.ts"])).toContain("outside");
  });

  it("refuses a duplicate, including through a symlink", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await writeFile(join(dir, "a.ts"), "x");
    await symlink(join(dir, "a.ts"), join(dir, "b.ts"));
    expect(await refusal(dir, ["a.ts", "./a.ts"])).toContain("twice");
    expect(await refusal(dir, ["a.ts", "b.ts"])).toContain("twice");
  });

  it("measures a boot input under the path used by the recipe", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const path = "tests/boot_gpu.qemu";
    await mkdir(join(dir, "tests"));
    await writeFile(join(dir, "machine.args"), "-no-reboot\n");
    await symlink("../machine.args", join(dir, path));
    const before = await measureInventionFiles(dir, [path], "op");
    expect(before).toMatchObject({ ok: true, value: [{ path }] });
    await writeFile(join(dir, "machine.args"), "-no-shutdown\n");
    const after = await measureInventionFiles(dir, [path], "op");
    expect(after).toMatchObject({ ok: true, value: [{ path }] });
    expect(after).not.toEqual(before);
  });

  it("refuses a file over 4 MiB", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await writeFile(join(dir, "big.ts"), Buffer.alloc(4 * 1024 * 1024 + 1, 97));
    expect(await refusal(dir, ["big.ts"])).toContain("4 MiB");
  });

  it("accepts a file of exactly 4 MiB", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await writeFile(join(dir, "edge.ts"), Buffer.alloc(4 * 1024 * 1024, 97));
    const result = await measureInventionFiles(dir, ["edge.ts"], "op");
    expect(result.ok).toBe(true);
  });

  it("gives the exact missing-file message for ENOENT", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    expect(await refusal(dir, ["nope.ts"])).toBe(
      'File "nope.ts" does not exist in the workspace.',
    );
  });

  it("names the system error code for other failures, not the missing-file message", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await writeFile(join(dir, "file.ts"), "x");
    expect(await refusal(dir, ["file.ts/child.ts"])).toBe(
      'Could not measure "file.ts/child.ts" (error ENOTDIR).',
    );
    expect(await refusal(dir, ["bad\0name.ts"])).toBe(
      'Could not measure "bad\0name.ts" (error ERR_INVALID_ARG_VALUE).',
    );
  });
});
