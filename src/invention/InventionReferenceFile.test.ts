import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import type { InventionReferencePorts } from "../application/invention/InventionReferencePorts.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  MAX_REFERENCE_BYTES,
  readInventionReference,
} from "./InventionReferenceFile.js";

/** A cut-down header; the micro sign takes two bytes, so bytes and characters differ. */
const HEADER = [
  "/* SPDX-License-Identifier: BSD-3-Clause */",
  "#ifndef VIRTIO_GPU_HW_H",
  "#define VIRTIO_GPU_HW_H",
  "#define VIRTIO_GPU_F_VIRGL 0 /* delay in µs */",
  "struct virtio_gpu_rect { __le32 x; __le32 y; __le32 width; __le32 height; };",
  "#endif",
  "",
].join("\n");

/** What a byte that is not UTF-8 decodes to: U+FFFD, the replacement character. */
const REPLACEMENT = String.fromCharCode(0xfffd);

/** Linux mounts procfs at /proc; its files report a size of 0 whatever they hold. */
const PROC_FILE = "/proc/self/status";
const hasProcfs = process.platform === "linux" && existsSync(PROC_FILE);

const sha256Of = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

const fileOf = async (name: string, body: string | Uint8Array) => {
  const dir = await createTestTempDirectory("rea-invention-reference-");
  const path = join(dir, name);
  await writeFile(path, body);
  return { dir, path };
};

const read = async (path: string, maxBytes?: number) => {
  const result = await readInventionReference(path, "op", maxBytes);
  if (!result.ok) throw result.error;
  return result.value;
};

const refusal = async (path: string, maxBytes?: number): Promise<string> => {
  const result = await readInventionReference(path, "op", maxBytes);
  if (result.ok) throw new Error(`expected a refusal of ${path}`);
  expect(result.error._tag).toBe("AnalysisInputError");
  return result.error.userMessage ?? "";
};

/** True for a refusal that says the request itself fits the input contract. */
const fitsContract = (result: { ok: boolean; error?: unknown }): boolean =>
  !result.ok && (result.error as AnalysisInputError).conformsToInputContract;

describe("readInventionReference", () => {
  it("reads a header back with its text, byte count and sha256", async () => {
    const bytes = Buffer.from(HEADER, "utf8");
    const { path } = await fileOf("virtio_gpu.h", bytes);
    expect(await read(path)).toEqual({
      path,
      sha256: sha256Of(bytes),
      bytes: bytes.length,
      text: HEADER,
    });
    expect(bytes.length).toBeGreaterThan(HEADER.length);
  });

  it("gives the real path of a file reached through a symlink", async () => {
    const { dir, path } = await fileOf("virtio_gpu.h", HEADER);
    const link = join(dir, "link.h");
    await symlink(path, link);
    const file = await read(link);
    expect(file.path).toBe(path);
    expect(file.text).toBe(HEADER);
  });

  it("serves the readReference port", async () => {
    const ports: InventionReferencePorts = {
      readReference: readInventionReference,
    };
    const { path } = await fileOf("a.h", "#define A 1\n");
    const result = await ports.readReference?.(path, "op");
    expect(result?.ok).toBe(true);
  });

  it("reads Latin-1 bytes as U+FFFD and digests the bytes as they are", async () => {
    const bytes = Buffer.concat([
      Buffer.from("/* Andr"),
      Buffer.from([0xe9]),
      Buffer.from(" */\n#define A 1\n"),
    ]);
    const { path } = await fileOf("old.h", bytes);
    const file = await read(path);
    expect(file.text).toBe(`/* Andr${REPLACEMENT} */\n#define A 1\n`);
    expect(file.bytes).toBe(bytes.length);
    expect(file.sha256).toBe(sha256Of(bytes));
  });

  it("leaves a byte order mark out of the text but not out of the digest", async () => {
    const bytes = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from("#define A 1\n"),
    ]);
    const { path } = await fileOf("bom.h", bytes);
    const file = await read(path);
    expect(file.text).toBe("#define A 1\n");
    expect(file.bytes).toBe(15);
    expect(file.sha256).toBe(sha256Of(bytes));
  });

  it("reads an empty file as empty text", async () => {
    const { path } = await fileOf("empty.h", "");
    expect(await read(path)).toEqual({
      path,
      sha256: sha256Of(new Uint8Array()),
      bytes: 0,
      text: "",
    });
  });
});

describe("readInventionReference refusals", () => {
  it("refuses a relative path, even of a file that exists", async () => {
    // Tests run from the repository root, where package.json exists.
    const message = await refusal("package.json");
    expect(message).toContain('"package.json"');
    expect(message).toContain("absolute path");
    expect(await refusal("")).toContain("absolute path");
  });

  it("refuses a missing path", async () => {
    const { dir, path } = await fileOf("a.h", "#define A 1\n");
    const missing = join(dir, "none.h");
    expect(await refusal(missing)).toBe(
      `Reference file "${missing}" was not found.`,
    );
    const below = join(path, "inner.h");
    expect(await refusal(below)).toBe(
      `Reference file "${below}" was not found.`,
    );
    const dangling = join(dir, "dangling.h");
    await symlink(missing, dangling);
    expect(await refusal(dangling)).toBe(
      `Reference file "${dangling}" was not found.`,
    );
  });

  it("refuses a directory", async () => {
    const { dir } = await fileOf("a.h", "#define A 1\n");
    expect(await refusal(dir)).toBe(
      `Reference file "${dir}" is a directory, not a file.`,
    );
  });

  it.skipIf(process.platform === "win32")(
    "refuses a device without opening it (skipped on Windows)",
    async () => {
      // Opened, /dev/null would read as an empty file and be accepted.
      expect(await refusal("/dev/null")).toBe(
        'Reference file "/dev/null" is not a regular file.',
      );
    },
  );

  it("refuses a file above the limit and reads one at the limit", async () => {
    const { path } = await fileOf("big.h", "x".repeat(65));
    expect(await refusal(path, 64)).toBe(
      `Reference file "${path}" has 65 bytes, above the limit of 64 bytes.`,
    );
    expect((await read(path, 65)).bytes).toBe(65);
    expect(MAX_REFERENCE_BYTES).toBe(4 * 1024 * 1024);
  });

  it("refuses a file that holds a NUL byte", async () => {
    const elf = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]);
    const { path } = await fileOf("driver.ko", elf);
    expect(await refusal(path)).toBe(
      `Reference file "${path}" is not a text file: it holds a NUL byte.`,
    );
  });

  it("refuses a path the file system rejects, without throwing", async () => {
    const message = await refusal("/nul\u0000byte.h");
    expect(message).toContain("could not be read");
  });

  it.skipIf(!hasProcfs)(
    "counts the bytes it read, not the size reported (skipped without /proc)",
    async () => {
      const file = await read(PROC_FILE);
      expect(file.bytes).toBeGreaterThan(16);
      expect(file.bytes).toBe(Buffer.byteLength(file.text));
      expect(await refusal(PROC_FILE, 16)).toBe(
        `Reference file "${PROC_FILE}" holds more than the limit of 16 bytes.`,
      );
    },
  );

  it("separates a contract violation from an unusable file", async () => {
    const relative = await readInventionReference("relative.h", "op");
    expect(fitsContract(relative)).toBe(false);
    const { dir } = await fileOf("a.h", "#define A 1\n");
    expect(fitsContract(await readInventionReference(dir, "op"))).toBe(true);
    const missing = await readInventionReference(join(dir, "none.h"), "op");
    expect(fitsContract(missing)).toBe(true);
  });
});
