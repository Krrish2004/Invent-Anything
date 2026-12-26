import { execFile } from "node:child_process";
import { readdir, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Name prefix of every sandbox folder IA creates. */
export const SANDBOX_PREFIX = "rea-ia-sandbox-";
/** Most files a sandbox copies. */
export const MAX_FILES = 50_000;
/** An untracked file larger than this (a data file, a model, a log) is not copied. */
export const MAX_UNTRACKED_FILE_BYTES = 8 * 1024 * 1024;
/** Most bytes a sandbox copies; a larger workspace is refused instead of filling the disk or RAM. */
export const MAX_SANDBOX_BYTES = 2 * 1024 * 1024 * 1024;
/** A sandbox folder older than this belongs to a run that died without disposing it. */
export const STALE_SANDBOX_MS = 12 * 60 * 60 * 1000;

const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git", ".ia", "dist"]);

/** Where sandboxes go: `REA_IA_SANDBOX_DIR`, else a cache folder on disk (`/tmp` is RAM on many systems). */
export const sandboxRootOf = (env: NodeJS.ProcessEnv = process.env): string =>
  env.REA_IA_SANDBOX_DIR !== undefined && env.REA_IA_SANDBOX_DIR !== ""
    ? resolve(env.REA_IA_SANDBOX_DIR)
    : join(homedir(), ".cache", "ia", "sandboxes");

/** The workspace's files, split into tracked and untracked; null outside a git repository. */
const gitFiles = async (
  root: string,
): Promise<{ tracked: string[]; untracked: string[] } | null> => {
  const list = async (args: string[]) => {
    const { stdout } = await run("git", ["ls-files", ...args, "-z"], {
      cwd: root,
      maxBuffer: 256 * 1024 * 1024,
      encoding: "utf8",
    });
    return stdout.split("\0").filter((name) => name !== "");
  };
  try {
    return {
      tracked: await list(["-c"]),
      untracked: await list(["-o", "--exclude-standard"]),
    };
  } catch {
    return null;
  }
};

const walkFiles = async (root: string): Promise<string[]> => {
  const found: string[] = [];
  const visit = async (directory: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (found.length > MAX_FILES) return;
      const name = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name))
          await visit(join(directory, entry.name), name);
      } else if (entry.isFile()) found.push(name);
    }
  };
  await visit(root, "");
  return found;
};

/** The files a sandbox copies, their total size, the large untracked files left out, and bytes per top-level folder. */
export interface SandboxPlan {
  readonly files: readonly string[];
  readonly bytes: number;
  readonly skipped: readonly string[];
  readonly byFolder: ReadonlyMap<string, number>;
  readonly listed: number;
}

/**
 * Plan the copy: tracked files always (in a git repository), untracked files only up to
 * {@link MAX_UNTRACKED_FILE_BYTES} each; outside git every file counts as untracked.
 */
export const planSandbox = async (root: string): Promise<SandboxPlan> => {
  const listed = await gitFiles(root);
  const tracked = new Set(listed?.tracked ?? []);
  const names = listed
    ? [...listed.tracked, ...listed.untracked]
    : await walkFiles(root);
  const files: string[] = [];
  const skipped: string[] = [];
  const byFolder = new Map<string, number>();
  let bytes = 0;
  for (const file of names) {
    // Tracked-but-deleted entries and links to non-files are skipped.
    const info = await stat(resolve(root, file)).catch(() => null);
    if (info === null || !info.isFile()) continue;
    if (!tracked.has(file) && info.size > MAX_UNTRACKED_FILE_BYTES) {
      skipped.push(file);
      continue;
    }
    files.push(file);
    bytes += info.size;
    const folder = file.includes("/") ? file.slice(0, file.indexOf("/")) : ".";
    byFolder.set(folder, (byFolder.get(folder) ?? 0) + info.size);
  }
  return { files, bytes, skipped, byFolder, listed: names.length };
};

const gib = (bytes: number): string =>
  bytes >= 1024 * 1024 * 1024
    ? `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GiB`
    : `${Math.ceil(bytes / 1024)} KiB`;

/** The refusal for a plan over the size limit, naming the largest folders. */
export const oversizeMessage = (
  plan: SandboxPlan,
  limit: number = MAX_SANDBOX_BYTES,
): string => {
  const largest = [...plan.byFolder]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([folder, size]) => `${folder} ${gib(size)}`)
    .join(", ");
  return `The workspace holds ${gib(plan.bytes)} of files to copy into a sandbox, over the ${gib(limit)} limit (largest: ${largest}); add data folders to .gitignore, or run without isolate.`;
};

/** Remove sandbox folders older than {@link STALE_SANDBOX_MS} under each root: leftovers of runs that died. */
export const removeStaleSandboxes = async (
  roots: readonly string[],
  now: number = Date.now(),
): Promise<string[]> => {
  const removed: string[] = [];
  for (const root of new Set(roots)) {
    const entries = await readdir(root, { withFileTypes: true }).catch(
      () => [],
    );
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith(SANDBOX_PREFIX))
        continue;
      const path = join(root, entry.name);
      const info = await stat(path).catch(() => null);
      if (info === null || now - info.mtimeMs < STALE_SANDBOX_MS) continue;
      await rm(path, { recursive: true, force: true });
      removed.push(path);
    }
  }
  return removed;
};

/** The folders searched for stale sandboxes: the sandbox root and the system temporary folder older versions used. */
export const staleSandboxRoots = (root: string): string[] => [root, tmpdir()];
