import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { resolve } from "node:path";

import type {
  InventionNoPin,
  InventionPin,
} from "../domain/invention/inventionExisting.js";
import type { InventionExistingSource } from "../domain/invention/inventionExistingSource.js";
import { isPathWithinRoot } from "../domain/localPath.js";

type FileSource = Extract<InventionExistingSource, { kind: "file" }>;

const digestOf = async (path: string): Promise<string> => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
};

const locate = async (
  workspace: string,
  path: string,
): Promise<string | InventionNoPin> => {
  try {
    const root = await realpath(workspace);
    const file = await realpath(resolve(root, path));
    if (!isPathWithinRoot(root, file))
      return { detail: `${path} resolves outside the workspace` };
    return (await stat(file)).isFile()
      ? file
      : { detail: `${path} is not a regular file` };
  } catch {
    return { detail: `${path} not found` };
  }
};

/** file: the sha256 of the workspace file at `path` must equal `sha256`; the file is streamed. */
export const filePin = async (
  workspace: string,
  source: FileSource,
): Promise<InventionPin | InventionNoPin> => {
  const file = await locate(workspace, source.path);
  if (typeof file !== "string") return file;
  const actual = await digestOf(file);
  return actual === source.sha256
    ? { digest: actual, detail: `${source.path} sha256 ${actual}` }
    : { detail: `${source.path} has sha256 ${actual}, not ${source.sha256}` };
};
