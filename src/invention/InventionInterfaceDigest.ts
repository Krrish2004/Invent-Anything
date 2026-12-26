import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { publicInterface } from "../domain/invention/inventionLanguageInterface.js";
import { languageOf } from "../domain/invention/inventionLanguageImports.js";
import { isPathWithinRoot } from "../domain/localPath.js";
import { err, ok, type Result } from "../domain/result.js";

const MAX_FILE_BYTES = 4 * 1024 * 1024;

const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

/** Hash the public interface of each file, or its whole content when the language is unknown; the digest ignores file order. */
export const digestInventionInterface = async (
  workspace: string,
  files: readonly string[],
  operation: string,
): Promise<Result<string, AnalysisError>> => {
  const refuse = (userMessage: string) =>
    err(new AnalysisInputError(operation, { userMessage }));
  const blocks: string[] = [];
  let current = workspace;
  try {
    const root = await realpath(workspace);
    for (const file of files) {
      current = file;
      const real = await realpath(resolve(root, file));
      if (!isPathWithinRoot(root, real))
        return refuse(`File "${file}" resolves outside the workspace.`);
      const info = await stat(real);
      if (!info.isFile() || info.size > MAX_FILE_BYTES)
        return refuse(`File "${file}" is not a readable source file.`);
      const path = relative(root, real).split(sep).join("/");
      const text = await readFile(real, "utf8");
      const lines = publicInterface(languageOf(path), text);
      blocks.push(`${path}\n${lines ? lines.join("\n") : sha256(text)}`);
    }
  } catch {
    return refuse(`Could not digest the interface of "${current}".`);
  }
  return ok(sha256(blocks.sort().join("\n\n")));
};
