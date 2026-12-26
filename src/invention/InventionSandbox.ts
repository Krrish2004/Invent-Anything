import {
  constants,
  copyFile,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  stat,
  symlink,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import type { InventionSandbox } from "../application/invention/InventionBuildChanges.js";
import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { err, ok, type Result } from "../domain/result.js";
import {
  MAX_FILES,
  MAX_SANDBOX_BYTES,
  oversizeMessage,
  planSandbox,
  removeStaleSandboxes,
  SANDBOX_PREFIX,
  sandboxRootOf,
  staleSandboxRoots,
} from "./InventionSandboxPlan.js";
import {
  sandboxSpaceRefusal,
  type SandboxSpaceOptions,
} from "./InventionSandboxSpace.js";

const copyAll = async (
  root: string,
  target: string,
  files: readonly string[],
): Promise<void> => {
  for (const file of files) {
    const destination = resolve(target, file);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(
      resolve(root, file),
      destination,
      constants.COPYFILE_FICLONE,
    );
  }
};

/**
 * Options for tests: the folder sandboxes go in (default `REA_IA_SANDBOX_DIR`, else
 * `~/.cache/ia/sandboxes`), the byte limit, and the seams of the free-space check.
 */
export interface SandboxOptions extends SandboxSpaceOptions {
  readonly root?: string;
  readonly maxBytes?: number;
}

/** Plan, check and make one sandbox copy; a copy that fails part-way removes its folder. */
const copyIntoSandbox = async (
  workspace: string,
  operation: string,
  options: SandboxOptions,
): Promise<Result<InventionSandbox, AnalysisError>> => {
  const refuse = (userMessage: string) =>
    err(new AnalysisInputError(operation, { userMessage }));
  let sandboxRoot: string | undefined;
  try {
    const root = await realpath(workspace);
    const parent = options.root ?? sandboxRootOf();
    await mkdir(parent, { recursive: true });
    await removeStaleSandboxes(staleSandboxRoots(parent));
    const plan = await planSandbox(root);
    if (plan.listed > MAX_FILES)
      return refuse(
        `The workspace has more than ${MAX_FILES} files, which is too many to copy into a sandbox.`,
      );
    const limit = options.maxBytes ?? MAX_SANDBOX_BYTES;
    if (plan.bytes > limit) return refuse(oversizeMessage(plan, limit));
    const shortage = await sandboxSpaceRefusal(parent, plan.bytes, options);
    if (shortage !== undefined) return refuse(shortage);
    const created = await mkdtemp(join(await realpath(parent), SANDBOX_PREFIX));
    sandboxRoot = created;
    await copyAll(root, created, plan.files);
    const modules = resolve(root, "node_modules");
    if ((await stat(modules).catch(() => null))?.isDirectory())
      await symlink(modules, join(created, "node_modules"), "dir");
    return ok({
      root: created,
      dispose: () => rm(created, { recursive: true, force: true }),
    });
  } catch {
    if (sandboxRoot !== undefined)
      await rm(sandboxRoot, { recursive: true, force: true });
    return refuse("Could not copy the workspace into a sandbox.");
  }
};

/** The last sandbox copy this process started; the next copy waits for it. */
let lastCopy: Promise<unknown> = Promise.resolve();

/**
 * Copy the workspace into a new sandbox folder, link its node_modules, and hand back a disposer.
 * Sandboxes go on disk (not the system temporary folder, which is RAM on many systems), large
 * untracked files are left out, a copy over the size limit is refused, and sandboxes left by runs
 * that died are removed first. A copy is also refused when the disk that holds the sandbox folder
 * has less free space than the copy plus a reserve (`REA_IA_SANDBOX_RESERVE_MB` MiB, default
 * 1024); a disk whose free space cannot be read is not checked. A process makes its copies one at
 * a time, in the order they were asked for, so each free-space check sees the copies before it.
 */
export const createInventionSandbox = (
  workspace: string,
  operation: string,
  options: SandboxOptions = {},
): Promise<Result<InventionSandbox, AnalysisError>> => {
  const made = lastCopy.then(() =>
    copyIntoSandbox(workspace, operation, options),
  );
  lastCopy = made.catch(() => undefined);
  return made;
};
