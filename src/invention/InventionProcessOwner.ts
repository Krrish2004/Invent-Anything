import { randomUUID } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  rmdir,
} from "node:fs/promises";
import { dirname, join } from "node:path";

import writeFileAtomic from "write-file-atomic";

import {
  processOwnerSchema,
  type ProcessOwner,
} from "../domain/invention/inventionRunOwners.js";
import { safeParseJson } from "../domain/safeJson.js";
import { parseLinuxProcessStat } from "../process/LinuxProcessStat.js";
import { observeProcessStartIdentityExit } from "../process/ProcessOwnershipObservation.js";

/** The file in a stage's run folder that names the process that made the stage. */
export const STAGE_OWNER_FILE = "owner.json";

/** This process as an owner: its pid and its start time, `""` where `/proc` does not tell it. */
export const currentProcessOwner = async (): Promise<ProcessOwner> => {
  const text = await readFile("/proc/self/stat", "utf8").catch(() => "");
  const stat = parseLinuxProcessStat(text);
  const pid = process.pid;
  return { pid, started: stat?.pid === pid ? stat.startTime : "" };
};

/**
 * Only a confirmed exit or a different process generation releases ownership.
 * Keep unknown owners, including pid-only records and unavailable observations.
 */
export const isOwnerAlive = async (owner: ProcessOwner): Promise<boolean> => {
  if (
    process.platform !== "linux" ||
    !Number.isSafeInteger(owner.pid) ||
    owner.pid < 1 ||
    !/^[1-9]\d{0,31}$/u.test(owner.started)
  )
    return true;
  try {
    const state = await observeProcessStartIdentityExit(
      owner.pid,
      `linux-starttime:${owner.started}`,
    );
    return state !== "exited";
  } catch {
    return true;
  }
};

/** Name this process as the owner of a stage's run folder. */
export const writeStageOwner = async (
  runDir: string,
  owner?: ProcessOwner,
): Promise<void> => {
  const path = join(runDir, STAGE_OWNER_FILE);
  const record = owner ?? (await currentProcessOwner());
  await writeFileAtomic(path, JSON.stringify(record), { encoding: "utf8" });
};

/** Publish a new backup directory only after its complete owner file is inside. */
export const createStageDirectory = async (
  red: string,
): Promise<{ folder: string; owner: ProcessOwner }> => {
  await mkdir(red, { recursive: true });
  if ((await realpath(red)) !== red)
    throw new Error("The backup directory is redirected.");
  const id = randomUUID();
  const folder = join(red, id);
  const fresh = join(dirname(red), `red-${id}.new`);
  const owner = await currentProcessOwner();
  await mkdir(fresh);
  try {
    await writeStageOwner(fresh, owner);
    await rename(fresh, folder);
    return { folder, owner };
  } catch (cause) {
    await rm(fresh, { recursive: true, force: true });
    throw cause;
  }
};

/** An orphan directory is disposable only with positive evidence that its owner ended. */
export const stageOwnerDead = async (runDir: string): Promise<boolean> => {
  let text: string;
  try {
    text = await readFile(join(runDir, STAGE_OWNER_FILE), "utf8");
  } catch {
    return false;
  }
  const json = safeParseJson(text);
  if (!json.ok) return false;
  const owner = processOwnerSchema.safeParse(json.value);
  return owner.success && !(await isOwnerAlive(owner.data));
};

/** Called under the stage lock only when no marker references the backups. */
export const sweepDeadStages = async (red: string): Promise<void> => {
  if ((await realpath(red).catch(() => null)) !== red) return;
  const names = await readdir(red).catch((): string[] => []);
  for (const name of names) {
    const folder = join(red, name);
    if (await stageOwnerDead(folder))
      await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
  await rmdir(red).catch(() => undefined);
};
