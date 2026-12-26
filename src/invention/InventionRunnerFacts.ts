import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { KERNEL_MARKER } from "../domain/invention/inventionRunnerFiles.js";
import {
  DEVICES_MARKER,
  DRIVERS_MARKER,
  KERNEL64_MARKER,
} from "../domain/invention/inventionRunnerInference.js";
import { safeParseJson } from "../domain/safeJson.js";
import { ok, type Result } from "../domain/result.js";

const MARKER_FILES = [
  "pyproject.toml",
  "pytest.ini",
  "setup.cfg",
  "go.mod",
  "Cargo.toml",
  "Makefile",
] as const;

const exists = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
};

const readPackageJson = async (workspace: string): Promise<unknown> => {
  try {
    const parsed = safeParseJson(
      await readFile(join(workspace, "package.json"), "utf8"),
    );
    return parsed.ok ? parsed.value : undefined;
  } catch {
    return undefined;
  }
};

/** A line that starts a `boot` target. `boot:=x` sets a variable, and `boot-all:` is another target. */
const BOOT_TARGET = /^boot:(?!=)/mu;

/** A line that starts with `REA_BOOT ?=`: the kernel Makefile includes the boot harness file. */
const REA_BOOT_LINE = /^REA_BOOT \?=/mu;

/** A line that is exactly `KARCH = x86_64`: the variant block of the 64-bit kernel workspace. */
const KARCH_64_LINE = /^KARCH = x86_64$/mu;

/** The scaffold includes root drivers in its kernel library even before that directory exists. */
const DRIVER_LIBRARY =
  /^KLIB_SRCS\s*:?=[^\n#]*\$\(wildcard drivers\/\*\.S drivers\/\*\.c\)/mu;
const KERNEL_HELPERS = ["arch/frame.h", "arch/mmio.h"] as const;

/** The text of the Makefile at the workspace root, or undefined when there is none to read. */
const readMakefile = async (workspace: string): Promise<string | undefined> => {
  try {
    return await readFile(join(workspace, "Makefile"), "utf8");
  } catch {
    return undefined;
  }
};

/** Whether the kernel scaffold's include flags search the root drivers folder. */
export const hasInventionDriverIncludes = async (
  workspace: string,
): Promise<boolean> => {
  const makefile = await readMakefile(workspace);
  return (
    makefile !== undefined &&
    /^KCFLAGS[ \t]*[:+?]?=[^\r\n]*[ \t]-I[ \t]*drivers(?=[ \t\r\n]|$)/mu.test(
      makefile,
    )
  );
};

/** True for a kernel workspace: the Makefile has a `boot` target and `arch/linker.ld` is a file. The caller reads the Makefile once and passes its text in. */
const isKernelWorkspace = async (
  workspace: string,
  makefile: string | undefined,
): Promise<boolean> =>
  makefile !== undefined &&
  BOOT_TARGET.test(makefile) &&
  (await exists(join(workspace, "arch", "linker.ld")));

/** The pseudo-files a kernel workspace gains beside its marker files, in the documented order. */
const kernelMarkers = (makefile: string): readonly string[] => {
  const markers: string[] = [KERNEL_MARKER];
  if (REA_BOOT_LINE.test(makefile)) markers.push(DEVICES_MARKER);
  if (KARCH_64_LINE.test(makefile)) markers.push(KERNEL64_MARKER);
  if (DRIVER_LIBRARY.test(makefile)) markers.push(DRIVERS_MARKER);
  return markers;
};

const kernelFacts = async (workspace: string, makefile: string) => {
  const present = await Promise.all(
    KERNEL_HELPERS.map((name) => exists(join(workspace, name))),
  );
  return [
    ...kernelMarkers(makefile),
    ...KERNEL_HELPERS.filter((_name, index) => present[index]),
  ];
};

/** Reads the facts test runner detection needs: package.json, which marker files exist at the root, and for a kernel workspace the markers read from its Makefile, which is read once. */
export const readRunnerFacts = async (
  workspace: string,
  // Reading facts never fails; the parameter keeps the port signature.
  _operation: string,
): Promise<
  Result<
    { readonly packageJson?: unknown; readonly files: readonly string[] },
    AnalysisError
  >
> => {
  const packageJson = await readPackageJson(workspace);
  const present = await Promise.all(
    MARKER_FILES.map((name) => exists(join(workspace, name))),
  );
  const found = MARKER_FILES.filter((_name, index) => present[index]);
  const makefile = await readMakefile(workspace);
  const files =
    makefile !== undefined && (await isKernelWorkspace(workspace, makefile))
      ? [...found, ...(await kernelFacts(workspace, makefile))]
      : found;
  return ok(packageJson === undefined ? { files } : { packageJson, files });
};
