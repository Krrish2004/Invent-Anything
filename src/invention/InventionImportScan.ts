import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  candidatePaths,
  importSpecifiers,
  languageOf,
  type InventionLanguage,
} from "../domain/invention/inventionLanguageImports.js";
import { isPathWithinRoot } from "../domain/localPath.js";
import { err, ok, type Result } from "../domain/result.js";
import { hasInventionDriverIncludes } from "./InventionRunnerFacts.js";

const MAX_FILE_BYTES = 4 * 1024 * 1024;

const isFile = async (path: string): Promise<boolean> =>
  stat(path).then(
    (info) => info.isFile(),
    () => false,
  );

const goModuleOf = async (root: string): Promise<string | undefined> => {
  try {
    const text = await readFile(resolve(root, "go.mod"), "utf8");
    return /^\s*module\s+(\S+)/mu.exec(text)?.[1];
  } catch {
    return undefined;
  }
};

const goDirFiles = async (
  root: string,
  candidate: string,
): Promise<string[]> => {
  const dir = candidate.slice(4);
  const base = dir === "." ? "" : `${dir}/`;
  try {
    const names = await readdir(resolve(root, dir), { withFileTypes: true });
    return names
      .filter(
        (e) =>
          e.isFile() && e.name.endsWith(".go") && !e.name.endsWith("_test.go"),
      )
      .map((e) => `${base}${e.name}`)
      .sort();
  } catch {
    return [];
  }
};

const resolveCandidates = async (
  root: string,
  language: InventionLanguage,
  candidates: readonly string[],
): Promise<string[]> => {
  const first = candidates[0];
  if (first === undefined) return [];
  if (language === "go") return goDirFiles(root, first);
  // A TS twin (.ts for .js) wins over the literal path, as in v2.
  const order =
    language === "typescript" && candidates.length === 2
      ? [...candidates].reverse()
      : candidates;
  if (language === "c") {
    const present = await Promise.all(
      candidates.map((c) => isFile(resolve(root, c))),
    );
    return candidates.filter((_c, index) => present[index]);
  }
  for (const candidate of order)
    if (await isFile(resolve(root, candidate))) return [candidate];
  return language === "typescript" ? [first] : [];
};

/**
 * Lists the workspace files that each named code file imports, resolved per language. With
 * `valueOnly`, TypeScript type-only imports are left out: they are erased at build time, so they
 * order nothing and must not join files into one unit. Test discovery and the import audit keep them.
 */
export const scanInventionImports = async (
  workspace: string,
  paths: readonly string[],
  operation: string,
  options: { readonly valueOnly?: boolean } = {},
): Promise<Result<ReadonlyMap<string, readonly string[]>, AnalysisError>> => {
  const refuse = (userMessage: string) =>
    err(new AnalysisInputError(operation, { userMessage }));
  const map = new Map<string, readonly string[]>();
  let current = workspace;
  try {
    const root = await realpath(workspace);
    let goModule: string | undefined;
    let goRead = false;
    let driversIncluded: boolean | undefined;
    for (const path of paths) {
      current = path;
      const real = await realpath(resolve(root, path));
      if (!isPathWithinRoot(root, real)) {
        return refuse(`File "${path}" resolves outside the workspace.`);
      }
      const reported = relative(root, real).split(sep).join("/");
      const language = languageOf(reported);
      if (language === null) {
        map.set(reported, []);
        continue;
      }
      const info = await stat(real);
      if (!info.isFile() || info.size > MAX_FILE_BYTES) {
        return refuse(`File "${path}" is not a readable source file.`);
      }
      if (language === "go" && !goRead) {
        goModule = await goModuleOf(root);
        goRead = true;
      }
      if (language === "c")
        driversIncluded ??= await hasInventionDriverIncludes(root);
      const text = await readFile(real, "utf8");
      const found = new Set<string>();
      for (const specifier of importSpecifiers(language, text, {
        valueOnly: options.valueOnly === true,
      })) {
        const candidates = candidatePaths(language, reported, specifier, {
          ...(goModule !== undefined && { goModule }),
          ...(driversIncluded === true && { driversIncluded }),
        });
        for (const hit of await resolveCandidates(root, language, candidates))
          found.add(hit);
      }
      map.set(reported, [...found]);
    }
  } catch {
    return refuse(`Could not scan imports of "${current}".`);
  }
  return ok(map);
};
