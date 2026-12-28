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
  writeFile,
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

const windows = process.platform === "win32";

export const absent = async (read) => {
  try {
    return await read();
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    return undefined;
  }
};

export const executable = async (name, environment, cwd = process.cwd()) => {
  const env = (key) =>
    environment[key] ??
    (windows
      ? Object.entries(environment).find(
          ([name]) => name.toUpperCase() === key,
        )?.[1]
      : undefined);
  const local = name.includes("/") || name.includes("\\");
  const paths = local
    ? [resolve(cwd, name)]
    : (env("PATH") ?? "")
        .split(delimiter)
        .filter(Boolean)
        .map((directory) => resolve(cwd, directory, name));
  const extensions =
    windows && !/\.[^\\/]+$/.test(name)
      ? (env("PATHEXT") ?? ".EXE;.CMD;.BAT").split(";")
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
  const match = /^(local|[a-f0-9]{40}) (local|[a-f0-9]{40}) (.+)$/.exec(
    description,
  );
  if (
    !match ||
    (match[2] === "local" && match[1] !== "local") ||
    !isAbsolute(match[3])
  )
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

export const launcherFilename = (name) => (windows ? `${name}.cmd` : name);
export const directoryLinkType = windows ? "junction" : "dir";

const launchers = (layout) =>
  ["ia", "rea"].map((name) => {
    const filename = launcherFilename(name);
    return {
      path: join(layout.bin, filename),
      target: join(layout.current, "bin", filename),
      content: windows
        ? Buffer.from(
            `@echo off\r\nsetlocal DisableDelayedExpansion\r\n"%~dp0..\\share\\invent-anything\\current\\bin\\${filename}" %*\r\n`,
          )
        : undefined,
    };
  });

const launcherOwned = async ({ path, target, content }, entry) => {
  if (windows)
    return (
      entry.isFile() &&
      entry.size === content.length &&
      (await readFile(path)).equals(content)
    );
  return (
    entry.isSymbolicLink() &&
    resolve(dirname(path), await readlink(path)) === target
  );
};

const createLauncher = ({ path, target, content }) =>
  windows
    ? writeFile(path, content, { flag: "wx" })
    : symlink(target, path, "file");

const removeLauncher = async (launcher) => {
  if (!(await launcherOwned(launcher, await lstat(launcher.path))))
    throw new Error(`Launcher changed while removing ${launcher.path}.`);
  await unlink(launcher.path);
};

export const ownedLaunchers = async (layout, rejectForeign = false) => {
  const owned = [];
  for (const launcher of launchers(layout)) {
    const { path } = launcher;
    const entry = await absent(() => lstat(path));
    if (!entry) continue;
    if (await launcherOwned(launcher, entry)) {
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
  const previous =
    windows && (await activeRelease(layout)) !== null
      ? join(layout.root, `.previous-${randomUUID()}`)
      : undefined;
  await symlink(release.path, next, directoryLinkType);
  const undo = [() => unlink(next)];
  try {
    for (const launcher of launchers(layout)) {
      if (owned.has(launcher.path)) continue;
      await createLauncher(launcher);
      undo.push(() => removeLauncher(launcher));
    }
    if (previous !== undefined) {
      // Windows cannot rename a directory junction over an existing junction.
      await rename(layout.current, previous);
      undo.push(() => rename(previous, layout.current));
    }
    await rename(next, layout.current);
    if (previous !== undefined) {
      undo.push(() => rename(layout.current, next));
      await unlink(previous);
    }
  } catch (error) {
    const problems = [];
    for (const recover of undo.reverse()) {
      try {
        await recover();
      } catch (cause) {
        problems.push(cause.message);
      }
    }
    if (problems.length)
      throw new Error(
        `${error.message} Activation recovery incomplete. ${problems.join(" ")}`,
        { cause: error },
      );
    throw error;
  }
};

export const deactivateRelease = async (layout, release) => {
  if ((await activeRelease(layout))?.path !== release.path)
    throw new Error(
      "The active installation changed. Preview uninstall again.",
    );
  const removed = [];
  const owned = new Set(await ownedLaunchers(layout));
  try {
    for (const launcher of launchers(layout)) {
      if (!owned.has(launcher.path)) continue;
      await removeLauncher(launcher);
      removed.push(launcher);
    }
    await unlink(layout.current);
  } catch (error) {
    const recovered = await Promise.allSettled(removed.map(createLauncher));
    const missing = removed.filter(
      (_, i) => recovered[i]?.status === "rejected",
    );
    if (missing.length)
      throw new Error(
        `${error.message} Unable to restore launchers: ${missing.map(({ path }) => path).join(", ")}.`,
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
  return {
    release: selected,
    complete: () => activateRelease(layout, selected),
  };
};
