import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";

import type { InventionReferenceFile } from "../application/invention/InventionReferencePorts.js";
import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { err, ok, type Result } from "../domain/result.js";

/** The largest reference file read: 4 MiB, the limit of a described source file. */
export const MAX_REFERENCE_BYTES = 4 * 1024 * 1024;

const ABSENT = new Set(["ENOENT", "ENOTDIR"]);
const NUL = 0;
const BYTE_ORDER_MARK = 0xfeff;

/** Why the file system did not give the file, in words that end a refusal. */
const failureOf = (cause: unknown): string => {
  const code =
    typeof cause === "object" && cause !== null && "code" in cause
      ? String(cause.code)
      : "unknown error";
  return ABSENT.has(code) ? "was not found" : `could not be read (${code})`;
};

/**
 * The start of the file, one byte more than `maxBytes` at most. A file that
 * grew after its size was checked, or whose size the file system does not
 * report (as under /proc), is seen to pass the limit without being held whole.
 */
const readStart = async (file: string, maxBytes: number): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  // `end` is the offset of the last byte to read, so this reads maxBytes + 1.
  for await (const chunk of createReadStream(file, { end: maxBytes }))
    chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
};

/**
 * Read a reference file the caller names by absolute path, such as the C
 * header /usr/include/linux/virtio_gpu.h, so that knowledge can cite it by
 * path and digest. The file may lie outside the workspace, as the target and
 * the evidence bundle of a gather may. It must be a regular text file of at
 * most `maxBytes`. The text is not decoded strictly: old headers hold Latin-1
 * bytes in comments, and those read as U+FFFD. Writes nothing; every failure
 * is a refusal that names the path and the reason.
 */
export const readInventionReference = async (
  path: string,
  operation: string,
  maxBytes: number = MAX_REFERENCE_BYTES,
): Promise<Result<InventionReferenceFile, AnalysisError>> => {
  const refuse = (reason: string) =>
    err(
      new AnalysisInputError(operation, {
        userMessage: `Reference file "${path}" ${reason}.`,
      }),
    );
  /** The path fits the contract; the file at it is the obstacle. */
  const refuseUnusable = (reason: string) =>
    err(
      new AnalysisInputError(operation, {
        userMessage: `Reference file "${path}" ${reason}.`,
        conformsToInputContract: true,
      }),
    );
  if (!isAbsolute(path)) return refuse("must be named by an absolute path");
  try {
    const real = await realpath(path);
    const info = await stat(real);
    if (info.isDirectory()) return refuseUnusable("is a directory, not a file");
    if (!info.isFile()) return refuseUnusable("is not a regular file");
    if (info.size > maxBytes)
      return refuseUnusable(
        `has ${info.size} bytes, above the limit of ${maxBytes} bytes`,
      );
    const bytes = await readStart(real, maxBytes);
    if (bytes.length > maxBytes)
      return refuseUnusable(`holds more than the limit of ${maxBytes} bytes`);
    if (bytes.includes(NUL))
      return refuseUnusable("is not a text file: it holds a NUL byte");
    const text = bytes.toString("utf8");
    return ok({
      path: real,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.length,
      text: text.charCodeAt(0) === BYTE_ORDER_MARK ? text.slice(1) : text,
    });
  } catch (cause: unknown) {
    return refuseUnusable(failureOf(cause));
  }
};
