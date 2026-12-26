import {
  bootSourceTestPath,
  isBootExpectFile,
} from "./inventionBootTestCommand.js";

const SUFFIX = /^(.*)\.(ts|tsx|js|jsx|mjs|cjs)$/u;

/**
 * The test path of a file in a C or kernel workspace, where tests live apart from sources in `tests/`.
 * Hardware code and host tools use the boot test of their name. A `.c` or `.h` file in a folder
 * named `src` uses `tests/test_<stem>.c` beside that folder.
 */
const workspaceTestPath = (file: string, dir: string): string | null => {
  const boot = bootSourceTestPath(file);
  if (boot !== undefined) return boot;
  const c = /^(.+)\.[ch]$/u.exec(file.slice(dir.length))?.[1];
  const inSrc = dir === "src/" || dir.endsWith("/src/");
  if (c !== undefined && inSrc && !c.startsWith("test_"))
    return `${dir.slice(0, -4)}tests/test_${c}.c`;
  return null;
};

/** The colocated test path IA recognises for a source file (`x.ts` -> `x.test.ts`), or null when it has no convention. */
export const colocatedTestPath = (file: string): string | null => {
  const cut = file.lastIndexOf("/");
  const dir = cut < 0 ? "" : file.slice(0, cut + 1);
  const base = file.slice(cut + 1);
  const code = SUFFIX.exec(base);
  if (code?.[1] !== undefined && code[2] !== undefined) {
    if (/\.(?:test|spec)$/u.test(code[1])) return null;
    const ext = code[2] === "jsx" || code[2] === "cjs" ? "js" : code[2];
    return `${dir}${code[1]}.test.${ext}`;
  }
  const py = /^(.+)\.py$/u.exec(base)?.[1];
  if (py !== undefined && !py.startsWith("test_") && !py.endsWith("_test"))
    return `${dir}test_${py}.py`;
  const go = /^(.+)\.go$/u.exec(base)?.[1];
  if (go !== undefined && !go.endsWith("_test")) return `${dir}${go}_test.go`;
  return workspaceTestPath(file, dir);
};

/**
 * The test file IA expects for one source file: its colocated test path, or null when it has none
 * or when that path is an expect file (`src/kmain.c` is checked against `tests/boot_kernel.expect`,
 * which is no test file).
 */
export const colocatedTestFile = (file: string): string | null => {
  const path = colocatedTestPath(file);
  return path === null || isBootExpectFile(path) ? null : path;
};

const dirOf = (path: string): string =>
  path.slice(0, path.lastIndexOf("/") + 1);

/**
 * The test path to suggest for a source file. The colocated path when its convention keeps tests in
 * another folder than the source (C and kernel workspaces: `tests/`), when a known test (the leaf's
 * recorded tests or any workspace test) already sits in the source file's folder, or when no test is
 * known at all. Otherwise the folder of a recorded test of the leaf, with the colocated file name,
 * since the runner does not discover tests beside this source.
 */
export const suggestedTestPath = (
  file: string,
  known: {
    readonly recorded: readonly string[];
    readonly workspace: readonly string[];
  },
): string | null => {
  const colocated = colocatedTestPath(file);
  if (colocated === null) return null;
  const folder = dirOf(file);
  if (dirOf(colocated) !== folder) return colocated;
  const all = [...known.recorded, ...known.workspace];
  if (all.length === 0 || all.some((test) => dirOf(test) === folder))
    return colocated;
  const recorded = known.recorded[0];
  if (recorded === undefined) return colocated;
  return `${dirOf(recorded)}${colocated.slice(folder.length)}`;
};
