import { constants } from "node:fs";
import {
  access,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rmdir,
  symlink,
  unlink,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import {
  basename,
  delimiter,
  dirname,
  isAbsolute,
  join,
  resolve,
} from "node:path";

export const absent = async (read) => {
  try {
    return await read();
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    return undefined;
  }
};

export const executable = async (name, environment, cwd = process.cwd()) => {
  const local = name.includes("/") || name.includes("\\");
  const paths = local
    ? [resolve(cwd, name)]
    : (environment.PATH ?? "")
        .split(delimiter)
        .filter(Boolean)
        .map((directory) => resolve(cwd, directory, name));
  const extensions =
    process.platform === "win32" && !/\.[^\\/]+$/.test(name)
      ? (environment.PATHEXT ?? ".EXE;.CMD;.BAT").split(";")
      : [""];
  for (const path of paths) {
    for (const extension of extensions) {
      const candidate = path + extension;
      try {
        if (!(await lstat(await realpath(candidate))).isFile()) continue;
        await access(candidate, constants.X_OK);
        return candidate;
      } catch (error) {
        if (!["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(error?.code))
          throw error;
      }
    }
  }
  return null;
};

export const releaseLayout = (home) => {
  const root = join(home, ".local", "share", "invent-anything");
  const current = join(root, "current");
  const bin = join(home, ".local", "bin");
  return {
    root,
    current,
    bin,
    releases: join(root, "releases"),
    lock: join(root, "install.lock"),
  };
};

const releaseName = /^build-[a-zA-Z0-9]+$/;

export const inspectRelease = async (layout, name) => {
  if (!releaseName.test(name))
    throw new Error(
      "Choose a release named build- followed by letters or digits.",
    );
  const path = join(layout.releases, name);
  const marker = join(path, ".ia-release");
  if (
    !(await absent(() => lstat(path)))?.isDirectory() ||
    !(await absent(() => lstat(marker)))?.isFile()
  )
    throw new Error(`No managed release at ${path}.`);
  const description = (await readFile(marker, "utf8")).trim();
  const match = /^(local|[a-f0-9]{40}) ([a-f0-9]{40}) (.+)$/.exec(description);
  if (!match || !isAbsolute(match[3]))
    throw new Error(`Invalid release marker at ${marker}.`);
  return {
    name,
    path,
    revision: match[1],
    rea_revision: match[2],
    node: match[3],
  };
};

export const activeRelease = async (layout) => {
  const entry = await absent(() => lstat(layout.current));
  if (entry === undefined) return null;
  if (!entry.isSymbolicLink())
    throw new Error(`Unmanaged installation path at ${layout.current}.`);
  const target = await readlink(layout.current);
  const path = resolve(layout.root, target);
  if (dirname(path) !== layout.releases)
    throw new Error(`Unmanaged release link at ${layout.current}.`);
  return inspectRelease(layout, basename(path));
};

export const retainedReleases = async (layout) => {
  const entries = await absent(() =>
    readdir(layout.releases, { withFileTypes: true }),
  );
  const releases = [];
  for (const entry of entries ?? []) {
    if (!entry.isDirectory() || !releaseName.test(entry.name)) continue;
    const marker = await absent(() =>
      lstat(join(layout.releases, entry.name, ".ia-release")),
    );
    if (marker?.isFile()) releases.push(entry.name);
  }
  return releases.sort();
};

export const ownedLaunchers = async (layout, rejectForeign = false) => {
  const owned = [];
  for (const name of ["ia", "rea"]) {
    const path = join(layout.bin, name);
    const entry = await absent(() => lstat(path));
    if (!entry) continue;
    if (
      entry.isSymbolicLink() &&
      resolve(layout.bin, await readlink(path)) ===
        join(layout.current, "bin", name)
    ) {
      owned.push(path);
      continue;
    }
    if (rejectForeign)
      throw new Error(
        `Existing ${path} is unmanaged. Review it before installing.`,
      );
  }
  return owned;
};

export const withInstallLock = async (layout, run) => {
  await mkdir(layout.root, { recursive: true });
  try {
    await mkdir(layout.lock);
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    throw new Error(`Installation already running. Check ${layout.lock}.`, {
      cause: error,
    });
  }
  try {
    return await run();
  } finally {
    await rmdir(layout.lock);
  }
};

export const activateRelease = async (layout, release) => {
  const next = join(layout.root, `.current-${randomUUID()}`);
  await mkdir(layout.bin, { recursive: true });
  const owned = new Set(await ownedLaunchers(layout, true));
  await symlink(release.path, next, "dir");
  const added = [];
  try {
    for (const name of ["ia", "rea"]) {
      const path = join(layout.bin, name);
      if (owned.has(path)) continue;
      await symlink(join(layout.current, "bin", name), path, "file");
      added.push(path);
    }
    await rename(next, layout.current);
  } catch (error) {
    for (const path of added) await unlink(path);
    await unlink(next);
    throw error;
  }
};

export const deactivateRelease = async (layout, release) => {
  if ((await activeRelease(layout))?.path !== release.path)
    throw new Error(
      "The active installation changed. Preview uninstall again.",
    );
  const removed = [];
  try {
    for (const path of await ownedLaunchers(layout)) {
      await unlink(path);
      removed.push(path);
    }
    await unlink(layout.current);
  } catch (error) {
    const recovered = await Promise.allSettled(
      removed.map((path) =>
        symlink(join(layout.current, "bin", basename(path)), path, "file"),
      ),
    );
    const missing = removed.filter(
      (_, i) => recovered[i]?.status === "rejected",
    );
    if (missing.length)
      throw new Error(
        `${error.message} Unable to restore launchers: ${missing.join(", ")}.`,
        { cause: error },
      );
    throw error;
  }
};

export const prepareActivation = async (home, currentPath, activationPath) => {
  const layout = releaseLayout(home);
  if (currentPath !== layout.current || !isAbsolute(activationPath))
    throw new Error(
      "Activation requires the user installation's stable release path.",
    );
  const current = await activeRelease(layout);
  const selected =
    activationPath === currentPath
      ? current
      : await inspectRelease(layout, basename(activationPath));
  if (
    !selected ||
    (activationPath !== currentPath && activationPath !== selected.path)
  )
    throw new Error("Activation requires an existing managed release.");
  return () => activateRelease(layout, selected);
};
