import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";

import { z } from "zod";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../domain/analysisErrorCore.js";
import { processOwnerSchema } from "../domain/invention/inventionRunOwners.js";
import {
  absoluteLocalPathStringSchema,
  isPathWithinRoot,
} from "../domain/localPath.js";
import { err, ok, type Result } from "../domain/result.js";
import { safeParseJson } from "../domain/safeJson.js";
import {
  linkIfFree,
  withStageLock,
  workspaceLocked,
} from "./InventionLedgerLock.js";
import {
  createStageDirectory,
  isOwnerAlive,
  sweepDeadStages,
} from "./InventionProcessOwner.js";

const OPERATION = "submit_invention_build";
const REMOVE = { recursive: true, force: true } as const;
const MALFORMED = "The staged-files marker is malformed; it was kept.";
const busy = () =>
  workspaceLocked(
    OPERATION,
    "Another red or mutation check is under way in this workspace. Repeat the call when that check has ended.",
  );
const refuse = (userMessage: string) =>
  err(new AnalysisInputError(OPERATION, { userMessage }));
const codeOf = (cause: unknown): unknown =>
  typeof cause === "object" && cause !== null && "code" in cause
    ? cause.code
    : undefined;

const entries = z.array(z.object({ file: z.string(), backup: z.string() }));
const markerSchema = z.union([
  z.strictObject({
    owner: processOwnerSchema,
    root: absoluteLocalPathStringSchema,
    token: z.string().min(1).optional(),
    entries,
  }),
  // Only the original bare list is a legacy marker. A damaged owner is never legacy.
  entries.transform((list) => ({ entries: list })),
]);
type Marker = z.infer<typeof markerSchema>;
type Verify = (file: string) => Promise<boolean>;
type StageOptions = { signal?: AbortSignal | undefined; verify?: Verify };
const markerOf = (root: string) => join(root, ".ia", "red-pending.json");
const redOf = (root: string) => join(root, ".ia", "red");

const readMarker = async (
  workspace: string,
): Promise<Result<Marker | null, AnalysisError>> => {
  try {
    const json = safeParseJson(await fs.readFile(markerOf(workspace), "utf8"));
    if (!json.ok) return refuse(MALFORMED);
    const parsed = markerSchema.safeParse(json.value);
    return parsed.success ? ok(parsed.data) : refuse(MALFORMED);
  } catch (cause) {
    return codeOf(cause) === "ENOENT"
      ? ok(null)
      : refuse("The staged-files marker could not be read.");
  }
};

const inside = (root: string, target: string): boolean =>
  root !== target && isPathWithinRoot(root, target);

/** Check both ends of every copy before changing any target. */
const restore = async (
  root: string,
  stage: Marker,
  verify?: Verify,
): Promise<Result<number, AnalysisError>> => {
  const red = redOf(root);
  const pairs = stage.entries.map((entry) => ({
    file: resolve(root, entry.file),
    backup: resolve(root, entry.backup),
  }));
  try {
    for (const { file, backup } of pairs) {
      if (!inside(root, file) || dirname(dirname(backup)) !== red)
        return refuse(MALFORMED);
      const existing = await fs.lstat(file).catch((cause: unknown) => {
        if (codeOf(cause) === "ENOENT") return null;
        throw cause;
      });
      const path = existing === null ? dirname(file) : file;
      const target = await fs.realpath(path);
      if (!isPathWithinRoot(root, target)) return refuse(MALFORMED);
      if ((await fs.realpath(backup)) !== backup) return refuse(MALFORMED);
    }
    for (const { file, backup } of pairs) {
      await fs.copyFile(backup, file);
      if (verify && !(await verify(file)))
        return refuse(`${file} could not be restored exactly.`);
    }
    // A failed copy must leave every backup and the marker intact for retry.
    await fs.rm(markerOf(root));
  } catch {
    return refuse("Restoring staged files after an interruption failed.");
  }
  for (const folder of new Set(pairs.map(({ backup }) => dirname(backup))))
    await fs.rm(folder, REMOVE).catch(() => undefined);
  await fs.rmdir(red).catch(() => undefined);
  return ok(pairs.length);
};

/** Re-read under the stage lock. The check's own token distinguishes calls in the same process. */
const recover = async (
  root: string,
  token?: string,
  verify?: Verify,
): Promise<Result<number, AnalysisError>> => {
  const read = await readMarker(root);
  if (!read.ok) return read;
  const stage = read.value;
  if (stage === null) {
    if (token !== undefined) return refuse("The stage marker is missing.");
    await sweepDeadStages(redOf(root));
    return ok(0);
  }
  const local = "owner" in stage && stage.root === root;
  if (token !== undefined) {
    if (!local || stage.token !== token)
      return refuse("The staged-files marker changed before restoration.");
  } else if (local && (await isOwnerAlive(stage.owner))) return ok(0);
  return restore(root, stage, verify);
};

/** Ledger reads leave live checks alone. A copied workspace can restore its own copy. */
export const restoreInterruptedStage = async (
  workspace: string,
  token?: string,
  verify?: Verify,
): Promise<Result<number, AnalysisError>> => {
  if (token === undefined) {
    const read = await readMarker(workspace);
    if (!read.ok) return read;
    if (read.value === null) {
      const red = await fs.stat(redOf(workspace)).catch(() => null);
      if (red === null) return ok(0);
    }
  }
  try {
    const root = await fs.realpath(workspace);
    return await withStageLock(root, OPERATION, () =>
      recover(root, token, verify),
    );
  } catch {
    return refuse("Restoring staged files after an interruption failed.");
  }
};

const backup = async (
  root: string,
  targets: readonly string[],
  token: string,
): Promise<Result<readonly string[], AnalysisError>> => {
  const red = redOf(root);
  const { folder, owner } = await createStageDirectory(red);
  let published = false;
  try {
    const list = [];
    for (const [index, target] of targets.entries()) {
      if (!inside(root, await fs.realpath(target)))
        return refuse("A staged file is outside the workspace.");
      const path = join(folder, String(index));
      await fs.copyFile(target, path);
      list.push({ file: relative(root, target), backup: relative(root, path) });
    }
    const draft = join(folder, "marker.json");
    const record = { owner, root, token, entries: list };
    await fs.writeFile(draft, JSON.stringify(record));
    published = await linkIfFree(draft, markerOf(root));
    return published ? ok(targets) : busy();
  } catch (cause) {
    const code = codeOf(cause);
    const path = (cause as { path?: unknown } | null)?.path;
    const detail = [
      typeof code === "string" ? code : undefined,
      typeof path === "string" ? relative(root, path) : undefined,
    ].filter((part) => part !== undefined);
    return refuse(
      `The staged files could not be backed up${detail.length > 0 ? ` (${detail.join(": ")})` : ""}.`,
    );
  } finally {
    if (!published || targets.length === 0) {
      await fs.rm(folder, REMOVE);
      await fs.rmdir(red).catch(() => undefined);
    }
  }
};

/** Serialize backup with restoration so a competing call can never back up an active mutant. */
export const stageFiles = async (
  workspace: string,
  files: readonly string[],
  token: string = randomUUID(),
): Promise<Result<readonly string[], AnalysisError>> => {
  try {
    const root = await fs.realpath(workspace);
    const targets = files.map((file) => resolve(root, file));
    if (!targets.every((target) => inside(root, target)))
      return refuse("A staged file is outside the workspace.");
    return await withStageLock(root, OPERATION, async () => {
      const recovered = await recover(root);
      if (!recovered.ok) return recovered;
      if (await fs.stat(markerOf(root)).catch(() => null)) return busy();
      return backup(root, targets, token);
    });
  } catch {
    return refuse("The staged files could not be backed up.");
  }
};

/** Only a successful stage owns a restore. Cancellation never skips finalization. */
export const withStagedFiles = async <T>(
  workspace: string,
  files: readonly string[],
  check: (targets: readonly string[]) => Promise<Result<T, AnalysisError>>,
  { signal, verify }: StageOptions = {},
): Promise<Result<T, AnalysisError>> => {
  const token = randomUUID();
  const staged = await stageFiles(workspace, files, token);
  if (!staged.ok) return staged;
  let result: Result<T, AnalysisError>;
  try {
    result = await check(staged.value);
  } catch {
    result = refuse("The check could not change its staged files.");
  } finally {
    const restored = await restoreInterruptedStage(workspace, token, verify);
    if (!restored.ok) result = restored;
  }
  return result.ok && signal?.aborted === true
    ? err(new AnalysisCancelledError(OPERATION, { cause: signal.reason }))
    : result;
};
