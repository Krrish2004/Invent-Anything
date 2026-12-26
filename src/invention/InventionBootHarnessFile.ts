import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import writeFileAtomic from "write-file-atomic";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { BOOT_HARNESS_FILE } from "../domain/invention/inventionRunnerFiles.js";
import { err, ok, type Result } from "../domain/result.js";

export { BOOT_HARNESS_FILE };

/** `scripts/ia.mjs`, two directories above `src/invention/` or `dist/invention/`. */
const CLI_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "scripts",
  "ia.mjs",
);

/** A word that make and the shell both take as it is: no space, quote, `$`, `#`, backslash or pattern character. */
const PLAIN_WORD = /^[\w@%+=:,./-]+$/u;

const HEADER = `# Written by ia invent on this machine, and written again by it. Do not edit: pass REA_BOOT=... to make.
# REA_BOOT is the command of the boot harness; make boot needs it for frame files and for DEBUG=1.
`;

/** The command line of the boot harness on this machine, to which `make boot` adds the options of one run. */
export const bootHarnessCommand = (): string[] => [
  process.execPath,
  CLI_PATH,
  "invention-boot",
];

/**
 * The text of `.rea-boot.mk` for a harness command: two comment lines, then `REA_BOOT ?=` and the
 * words joined by single spaces. Nothing is quoted. When a word is not plain (it is empty, or holds
 * a space, a quote, `$`, `#` or any other character that make or the shell would read), REA_BOOT is
 * left empty and one more comment line names the word, spelled as JSON so that it stays on its
 * line: `make boot` then fails with a line that names REA_BOOT, and never runs half a command.
 */
export const bootHarnessFileText = (command: readonly string[]): string => {
  const odd = command.find((word) => !PLAIN_WORD.test(word));
  if (odd === undefined)
    return `${HEADER}${["REA_BOOT ?=", ...command].join(" ")}\n`;
  return `${HEADER}# REA_BOOT is left empty: the word ${JSON.stringify(odd)} of the harness command cannot be written here unquoted. Pass REA_BOOT='...' to make, each word quoted for the shell.\nREA_BOOT ?=\n`;
};

/**
 * Write `.rea-boot.mk` at the root of a kernel workspace, in place of an older one: it holds paths
 * of this machine, so every scaffold writes it again. The file is replaced in one step, so a
 * `make boot` that runs at the same time reads the old text or the new one, and a write that fails
 * leaves the old file. The workspace folder must exist.
 */
export const writeBootHarnessFile = async (
  workspace: string,
  operation: string,
): Promise<Result<null, AnalysisError>> => {
  const path = join(workspace, BOOT_HARNESS_FILE);
  const text = bootHarnessFileText(bootHarnessCommand());
  try {
    await writeFileAtomic(path, text, { encoding: "utf8" });
  } catch (cause: unknown) {
    const userMessage = `Cannot write ${BOOT_HARNESS_FILE} in workspace ${workspace}.`;
    return err(new AnalysisInputError(operation, { userMessage, cause }));
  }
  return ok(null);
};
