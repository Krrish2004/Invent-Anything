import { createHash } from "node:crypto";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { pinExistingSource } from "./InventionPins.js";

const hex = (data: string): string =>
  createHash("sha256").update(data).digest("hex");
const file = (path: string, sha256: string) =>
  ({ kind: "file", path, sha256 }) as const;
const pin = async (dir: string, path: string, sha256: string) => {
  const result = await pinExistingSource(dir, file(path, sha256), "test");
  if (!result.ok) throw result.error;
  return result.value;
};

describe("file pin", () => {
  it("pins a file whose digest matches", async () => {
    const dir = await createTestTempDirectory("rea-file-pin-");
    await mkdir(join(dir, "boot"));
    await writeFile(join(dir, "boot", "kernel.img"), "kernel");
    const sha = hex("kernel");
    expect(await pin(dir, "boot/kernel.img", sha)).toEqual({
      digest: sha,
      detail: `boot/kernel.img sha256 ${sha}`,
    });
  });

  it("explains a different digest", async () => {
    const dir = await createTestTempDirectory("rea-file-pin-");
    await writeFile(join(dir, "k.img"), "kernel");
    expect(await pin(dir, "k.img", "0".repeat(64))).toEqual({
      detail: `k.img has sha256 ${hex("kernel")}, not ${"0".repeat(64)}`,
    });
  });

  it("explains a missing file and a directory", async () => {
    const dir = await createTestTempDirectory("rea-file-pin-");
    await mkdir(join(dir, "d"));
    expect(await pin(dir, "nope.img", "0".repeat(64))).toEqual({
      detail: "nope.img not found",
    });
    expect(await pin(dir, "d", "0".repeat(64))).toEqual({
      detail: "d is not a regular file",
    });
  });

  it("refuses a symlink that escapes the workspace", async () => {
    const dir = await createTestTempDirectory("rea-file-pin-");
    const outside = await createTestTempDirectory("rea-file-pin-out-");
    await writeFile(join(outside, "secret"), "x");
    await symlink(join(outside, "secret"), join(dir, "link"));
    expect(await pin(dir, "link", hex("x"))).toEqual({
      detail: "link resolves outside the workspace",
    });
  });
});
