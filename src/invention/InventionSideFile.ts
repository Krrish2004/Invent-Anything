import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { isPathWithinRoot } from "../domain/localPath.js";
import { err, ok, type Result } from "../domain/result.js";

const MAX_BYTES = 4 * 1024 * 1024;

const codeOf = (cause: unknown): string =>
  typeof cause === "object" && cause !== null && "code" in cause
    ? String(cause.code)
    : "UNKNOWN";

/** Read an optional workspace input without reading through a link outside the workspace. */
export const readInventionSideFile = async (
  workspace: string,
  path: string,
  operation: string,
): Promise<Result<string | undefined, AnalysisError>> => {
  const refuse = (reason: string) =>
    err(
      new AnalysisInputError(operation, {
        userMessage: `Cannot read the side file ${path}: ${reason}`,
      }),
    );
  const outside = "it must be a relative file inside the workspace";
  if (
    isAbsolute(path) ||
    !isPathWithinRoot(workspace, resolve(workspace, path))
  )
    return refuse(outside);
  try {
    const root = await realpath(workspace);
    const target = await realpath(resolve(root, path)).catch(
      (cause: unknown) => {
        if (codeOf(cause) === "ENOENT") return undefined;
        throw cause;
      },
    );
    if (target === undefined) return ok(undefined);
    if (!isPathWithinRoot(root, target)) return refuse(outside);
    const info = await stat(target);
    if (!info.isFile()) return refuse("it is not a regular file");
    if (info.size > MAX_BYTES) return refuse("it exceeds 4 MiB");
    const chunks: Buffer[] = [];
    // The end offset is inclusive. A file that grew can exceed the limit by one byte.
    for await (const chunk of createReadStream(target, { end: MAX_BYTES }))
      chunks.push(chunk as Buffer);
    const bytes = Buffer.concat(chunks);
    return bytes.length > MAX_BYTES
      ? refuse("it exceeds 4 MiB")
      : ok(bytes.toString("utf8"));
  } catch (cause) {
    return refuse(codeOf(cause));
  }
};
