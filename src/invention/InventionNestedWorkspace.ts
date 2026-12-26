import { mkdir, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { isPathWithinRoot } from "../domain/localPath.js";
import { err, ok, type Result } from "../domain/result.js";

const refuse = (operation: string, userMessage: string) =>
  err<AnalysisError>(new AnalysisInputError(operation, { userMessage }));

const errorCode = (cause: unknown): string => {
  if (typeof cause === "object" && cause !== null && "code" in cause) {
    return String(cause.code);
  }
  return cause instanceof Error ? cause.message : String(cause);
};

/** Whether `folder`, a path at or below `root`, lies in the workspace's `.ia` folder. */
const inDotIa = (root: string, folder: string): boolean =>
  relative(root, folder).split(sep).includes(".ia");

/** Why the absolute `folder` cannot hold a nested invention of the workspace at `root`; null when it lies strictly inside it and outside `.ia/`. */
const placeProblem = (root: string, folder: string): string | null => {
  if (!isPathWithinRoot(root, folder)) return "outside the workspace";
  if (relative(root, folder) === "") return "the workspace itself";
  return inDotIa(root, folder) ? "within the workspace's .ia folder" : null;
};

/** The real path of the deepest folder on the way to `path` that exists. */
const realAncestor = async (path: string): Promise<string> => {
  try {
    return await realpath(path);
  } catch (cause: unknown) {
    const parent = dirname(path);
    if (errorCode(cause) !== "ENOENT" || parent === path) throw cause;
    return await realAncestor(parent);
  }
};

/**
 * The real absolute folder of the nested invention at `path` inside the workspace. With `create` the
 * folder is made first; without it a missing folder gives null. Refused: an absolute path, the
 * workspace itself, a place outside the workspace or inside its `.ia/`, a link that leads to one of
 * those, and a path that is not a folder. Nothing is created outside the workspace or inside its
 * `.ia/`.
 */
export const resolveNestedWorkspace = async (
  workspace: string,
  path: string,
  operation: string,
  create = false,
): Promise<Result<string | null, AnalysisError>> => {
  const named = `Nested invention path "${path}"`;
  if (isAbsolute(path))
    return refuse(operation, `${named} must be relative to the workspace.`);
  let root: string;
  try {
    root = await realpath(workspace);
  } catch (cause: unknown) {
    return refuse(
      operation,
      `Cannot resolve workspace ${workspace}: ${errorCode(cause)}`,
    );
  }
  const folder = resolve(root, path);
  const asked = placeProblem(root, folder);
  if (asked !== null)
    return refuse(
      operation,
      `${named} is ${asked}; name a folder of its own inside the workspace.`,
    );
  try {
    if (create) {
      // A link on the way must not make mkdir write outside the workspace or into its .ia folder.
      const ancestor = await realAncestor(folder);
      if (!isPathWithinRoot(root, ancestor))
        return refuse(
          operation,
          `${named} passes through a link that leaves the workspace.`,
        );
      if (inDotIa(root, ancestor))
        return refuse(
          operation,
          `${named} passes through a link into the workspace's .ia folder.`,
        );
      await mkdir(folder, { recursive: true });
    }
    const real = await realpath(folder);
    const reached = placeProblem(root, real);
    if (reached !== null)
      return refuse(
        operation,
        `${named} resolves to ${real}, which is ${reached}.`,
      );
    return (await stat(real)).isDirectory()
      ? ok(real)
      : refuse(operation, `${named} is not a folder.`);
  } catch (cause: unknown) {
    return !create && errorCode(cause) === "ENOENT"
      ? ok(null)
      : refuse(
          operation,
          `${named} cannot be ${create ? "created" : "resolved"}: ${errorCode(cause)}`,
        );
  }
};
