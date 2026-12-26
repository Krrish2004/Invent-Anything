import { compositeKey } from "../domain/unicodeCodePointOrder.js";
import { builtinModules } from "node:module";
import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  importSpecifiers,
  languageOf,
  type InventionLanguage,
} from "../domain/invention/inventionLanguageImports.js";
import { isPathWithinRoot } from "../domain/localPath.js";
import { err, ok, type Result } from "../domain/result.js";
import {
  loadPackageIndex,
  type PackageEcosystem,
  type PackageIndex,
} from "./InventionPackageIndex.js";

const MAX_FILE_BYTES = 4 * 1024 * 1024;
const BUILTINS = new Set(builtinModules);
const RUST_BUILTIN_ROOTS = new Set([
  "crate",
  "self",
  "super",
  "std",
  "core",
  "alloc",
  "proc_macro",
  "test",
]);
const NPM_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/iu;

/** An external package a file imports, with the version to pin. */
export interface ImportedPackage {
  readonly ecosystem: PackageEcosystem;
  readonly name: string;
  readonly version: string;
}

/** What a scan found: resolved packages per file, and package names with no resolvable version. */
export interface PackageImportScan {
  readonly imports: ReadonlyMap<string, readonly ImportedPackage[]>;
  readonly unresolved: ReadonlyMap<string, readonly string[]>;
}

type NamePair = [PackageEcosystem, string];

interface Roots {
  readonly root: string;
  readonly goModule: string | undefined;
}

const exists = async (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  );

const npmNameOf = (specifier: string): string | null => {
  if (/^[./#]|^node:|^[a-z]+:/iu.test(specifier)) return null;
  if (BUILTINS.has(specifier)) return null;
  const parts = specifier.split("/");
  const name = specifier.startsWith("@")
    ? parts.slice(0, 2).join("/")
    : parts[0];
  if (name === undefined || !NPM_NAME.test(name) || BUILTINS.has(name))
    return null;
  return name;
};

const goNameOf = (
  specifier: string,
  goModule: string | undefined,
): string | null => {
  if (
    goModule !== undefined &&
    (specifier === goModule || specifier.startsWith(`${goModule}/`))
  )
    return null;
  // No dot in the first path element means the standard library.
  return /^[^/]*\./u.test(specifier) ? specifier : null;
};

const rustRoots = (text: string, localMods: ReadonlySet<string>): string[] => {
  const inline = [
    ...text.matchAll(/^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*\{/gmu),
  ];
  const local = new Set([...localMods, ...inline.map((m) => m[1] ?? "")]);
  const found = [
    ...text.matchAll(
      /^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+(?:::)?([A-Za-z_]\w*)\s*(?:::|;)/gmu,
    ),
    ...text.matchAll(/^\s*extern\s+crate\s+([A-Za-z_]\w*)/gmu),
  ].map((m) => m[1] ?? "");
  return found.filter(
    (name) => !RUST_BUILTIN_ROOTS.has(name) && !local.has(name),
  );
};

const isLocalPython = async (
  { root }: Roots,
  file: string,
  name: string,
): Promise<boolean> => {
  const dirs = [root, resolve(root, "src"), dirname(resolve(root, file))];
  for (const dir of dirs)
    if (
      (await exists(resolve(dir, `${name}.py`))) ||
      (await exists(resolve(dir, name)))
    )
      return true;
  return false;
};

/** The package names a file imports, by ecosystem, before any version lookup. */
const namesIn = async (
  language: InventionLanguage,
  file: string,
  text: string,
  roots: Roots,
): Promise<NamePair[]> => {
  const specifiers = importSpecifiers(language, text);
  if (language === "typescript")
    return specifiers.flatMap((s) => {
      const name = npmNameOf(s);
      return name === null ? [] : [["npm", name] as NamePair];
    });
  if (language === "go")
    return specifiers.flatMap((s) => {
      const name = goNameOf(s, roots.goModule);
      return name === null ? [] : [["go", name] as NamePair];
    });
  if (language === "rust") {
    const mods = new Set(
      specifiers.filter((s) => s.startsWith("mod:")).map((s) => s.slice(4)),
    );
    return rustRoots(text, mods).map((name) => ["crates", name] as NamePair);
  }
  const out: NamePair[] = [];
  for (const specifier of specifiers) {
    if (specifier.startsWith(".")) continue;
    const name = specifier.split(".")[0] ?? "";
    if (name !== "" && !(await isLocalPython(roots, file, name)))
      out.push(["pypi", name]);
  }
  return out;
};

const lookup = (
  index: PackageIndex,
  ecosystem: PackageEcosystem,
  name: string,
): ImportedPackage | undefined => {
  if (ecosystem !== "go") return index.find(ecosystem, name);
  // A Go import path names a package inside a module: the longest listed module prefix wins.
  for (
    let path = name;
    path !== "";
    path = path.slice(0, path.lastIndexOf("/"))
  ) {
    const found = index.find("go", path);
    if (found !== undefined) return found;
    if (!path.includes("/")) break;
  }
  return undefined;
};

const goModuleOf = async (root: string): Promise<string | undefined> => {
  try {
    const text = await readFile(resolve(root, "go.mod"), "utf8");
    return /^\s*module\s+(\S+)/mu.exec(text)?.[1];
  } catch {
    return undefined;
  }
};

/**
 * The external packages each file imports, with versions to pin: npm from the
 * lock file else the declared range, Python from poetry.lock or
 * requirements.txt (or pyproject), Rust from Cargo.lock, Go from go.mod. A
 * name with no resolvable version is left out of `imports` and listed in
 * `unresolved`. Python module names are matched to distribution names as
 * spelled, so a module whose distribution is named differently is unresolved.
 */
export const scanPackageImportsDetailed = async (
  workspace: string,
  files: readonly string[],
  operation: string,
): Promise<Result<PackageImportScan, AnalysisError>> => {
  const refuse = (userMessage: string) =>
    err(new AnalysisInputError(operation, { userMessage }));
  const imports = new Map<string, readonly ImportedPackage[]>();
  const unresolved = new Map<string, readonly string[]>();
  let current = workspace;
  try {
    const root = await realpath(workspace);
    const index = await loadPackageIndex(root);
    const roots: Roots = { root, goModule: await goModuleOf(root) };
    for (const path of files) {
      current = path;
      const real = await realpath(resolve(root, path));
      if (!isPathWithinRoot(root, real))
        return refuse(`File "${path}" resolves outside the workspace.`);
      const reported = relative(root, real).split(sep).join("/");
      const language = languageOf(reported);
      const info = await stat(real);
      if (language === null) {
        imports.set(reported, []);
        continue;
      }
      if (!info.isFile() || info.size > MAX_FILE_BYTES)
        return refuse(`File "${path}" is not a readable source file.`);
      const text = await readFile(real, "utf8");
      const found = new Map<string, ImportedPackage>();
      const missing = new Set<string>();
      for (const [ecosystem, name] of await namesIn(
        language,
        reported,
        text,
        roots,
      )) {
        const hit = lookup(index, ecosystem, name);
        if (hit === undefined) missing.add(name);
        else
          found.set(compositeKey([hit.ecosystem, hit.name]), {
            ecosystem: hit.ecosystem,
            name: hit.name,
            version: hit.version,
          });
      }
      imports.set(
        reported,
        [...found.values()].sort((a, b) => a.name.localeCompare(b.name)),
      );
      unresolved.set(reported, [...missing].sort());
    }
  } catch {
    return refuse(`Could not scan package imports of "${current}".`);
  }
  return ok({ imports, unresolved });
};

/** The port form: file to its external packages with versions; unresolved names are dropped silently. */
export const scanPackageImports = async (
  workspace: string,
  files: readonly string[],
  operation: string,
): Promise<
  Result<ReadonlyMap<string, readonly ImportedPackage[]>, AnalysisError>
> => {
  const scanned = await scanPackageImportsDetailed(workspace, files, operation);
  return scanned.ok ? ok(scanned.value.imports) : scanned;
};
