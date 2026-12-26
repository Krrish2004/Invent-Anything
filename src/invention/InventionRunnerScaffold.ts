import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { writeBootHarnessFile } from "./InventionBootHarnessFile.js";
import { C_SCAFFOLD_FILES } from "./InventionCScaffold.js";
import { KERNEL64_SCAFFOLD_FILES } from "./InventionKernel64Scaffold.js";
import { KERNEL_SCAFFOLD_FILES } from "./InventionKernelScaffold.js";
import { err, ok, type Result } from "../domain/result.js";

/** A directory name as an npm package name: lowercase, URL-safe, no leading dot, underscore or dash. */
export const packageNameOf = (workspace: string): string => {
  const cleaned = basename(resolve(workspace))
    .toLowerCase()
    .replace(/[^a-z0-9._~-]+/g, "-")
    .replace(/^[._-]+/, "")
    .replace(/-+$/, "");
  return cleaned === "" ? "workspace" : cleaned.slice(0, 214);
};

/** A distribution name PEP 508 accepts: letters, digits, dots, dashes and underscores, starting and ending alphanumeric. */
const pythonNameOf = (workspace: string): string => {
  const cleaned = basename(resolve(workspace))
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
  return cleaned === "" ? "workspace" : cleaned;
};

const nodeProject = (workspace: string): string =>
  `${JSON.stringify(
    {
      name: packageNameOf(workspace),
      private: true,
      type: "module",
      scripts: { test: "node --test" },
    },
    null,
    2,
  )}\n`;

const pythonProject = (workspace: string): string =>
  `[project]\nname = "${pythonNameOf(workspace)}"\nversion = "0.0.0"\n\n[tool.pytest.ini_options]\ntestpaths = ["."]\n`;

/**
 * Write the smallest project that runner detection recognises in an empty workspace: package.json
 * with a test script for node, pyproject.toml with a pytest section for python, Makefile with check.h for c, the C project plus arch/ and a `make boot` target for kernel, and the same for kernel64 with x86_64 in long mode. An existing file stays; .rea-boot.mk, written for the two kernel runners, is replaced every time, in place of an older one.
 */
export const scaffoldInventionRunner = async (
  workspace: string,
  runner: "node" | "python" | "c" | "kernel" | "kernel64",
  operation: string,
): Promise<Result<null, AnalysisError>> => {
  const files: readonly (readonly [string, string])[] =
    runner === "node"
      ? [["package.json", nodeProject(workspace)]]
      : runner === "python"
        ? [["pyproject.toml", pythonProject(workspace)]]
        : runner === "kernel64"
          ? KERNEL64_SCAFFOLD_FILES
          : runner === "kernel"
            ? KERNEL_SCAFFOLD_FILES
            : C_SCAFFOLD_FILES;
  for (const [name, body] of files) {
    try {
      await mkdir(dirname(join(workspace, name)), { recursive: true });
      // The wx flag fails when the file exists, so nothing is overwritten.
      await writeFile(join(workspace, name), body, { flag: "wx" });
    } catch (cause: unknown) {
      if ((cause as NodeJS.ErrnoException).code === "EEXIST") continue;
      const userMessage = `Cannot write ${name} in workspace ${workspace}.`;
      return err(new AnalysisInputError(operation, { userMessage, cause }));
    }
  }
  if (runner === "kernel" || runner === "kernel64") {
    const harness = await writeBootHarnessFile(workspace, operation);
    if (!harness.ok) return harness;
  }
  return ok(null);
};
