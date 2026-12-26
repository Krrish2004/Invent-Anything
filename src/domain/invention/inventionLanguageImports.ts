import { cCandidates, cSpecifiers } from "./inventionCImports.js";

export type InventionLanguage = "typescript" | "python" | "go" | "rust" | "c";

export type LanguageImportContext = {
  readonly goModule?: string;
  readonly driversIncluded?: boolean;
};

const EXTENSIONS: ReadonlyMap<string, InventionLanguage> = new Map([
  ...["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"].map(
    (ext) => [ext, "typescript"] as const,
  ),
  ["py", "python"] as const,
  ["go", "go"] as const,
  ["rs", "rust"] as const,
  ["c", "c"] as const,
  ["h", "c"] as const,
]);

export const languageOf = (path: string): InventionLanguage | null => {
  const dot = path.lastIndexOf(".");
  if (dot <= path.lastIndexOf("/")) return null;
  return EXTENSIONS.get(path.slice(dot + 1)) ?? null;
};

const TS_SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(["'])([^"'\n]+)\1/gu;

const TYPE_STATEMENT =
  /\b(?:import|export)\s+type\s+(?!from\b)[^"';]*?\bfrom\s*(["'])[^"'\n]+\1/gu;
const NAMED_STATEMENT =
  /\b(?:import|export)\s*\{([^}]*)\}\s*from\s*(["'])[^"'\n]+\2/gu;

const allTypeNames = (clause: string): boolean => {
  const items = clause.split(",").filter((item) => item.trim() !== "");
  return items.length > 0 && items.every((i) => /^\s*type\s+\w/u.test(i));
};

/** Blanks statements that import only types, so they add no dependency. */
const withoutTypeOnly = (text: string): string =>
  text
    .replace(TYPE_STATEMENT, "")
    .replace(NAMED_STATEMENT, (all, clause: string) =>
      allTypeNames(clause) ? "" : all,
    );

const unique = (items: readonly string[]): string[] => [...new Set(items)];

const firstWord = (item: string): string =>
  item
    .trim()
    .split(/\s+as\s+/u)[0]
    ?.trim() ?? "";

const pythonSpecifiers = (text: string): string[] => {
  const joined = text.replace(
    /^(\s*from\s+[^\n(]+import\s*)\(([^)]*)\)/gmu,
    (_all, head: string, names: string) =>
      `${head}${names.replace(/\s+/gu, " ")}`,
  );
  const found: string[] = [];
  for (const raw of joined.split("\n")) {
    const line = raw.replace(/#.*$/u, "");
    const plain = /^\s*import\s+(.+)$/u.exec(line);
    if (plain) {
      for (const part of (plain[1] ?? "").split(","))
        found.push(firstWord(part));
      continue;
    }
    const from = /^\s*from\s+(\.*)([\w.]*)\s+import\s+(.+)$/u.exec(line);
    if (!from) continue;
    const [dots = "", module = "", names = ""] = from.slice(1);
    if (module) found.push(dots + module);
    else
      for (const name of names.split(","))
        if (firstWord(name) !== "*") found.push(dots + firstWord(name));
  }
  return found.filter((item) => item !== "");
};

const goSpecifiers = (text: string): string[] => {
  const found: { index: number; spec: string }[] = [];
  const entry = /^\s*(?:[\w.]+\s+)?"([^"\n]+)"/u;
  for (const block of text.matchAll(/\bimport\s*\(([^)]*)\)/gu))
    (block[1] ?? "").split("\n").forEach((line, offset) => {
      const spec = entry.exec(line)?.[1];
      if (spec) found.push({ index: block.index + offset / 1000, spec });
    });
  for (const single of text.matchAll(
    /^\s*import\s+((?:[\w.]+\s+)?"[^"\n]+")/gmu,
  )) {
    const spec = entry.exec(single[1] ?? "")?.[1];
    if (spec) found.push({ index: single.index, spec });
  }
  return found.sort((a, b) => a.index - b.index).map((item) => item.spec);
};

const expandRustUse = (path: string): string[] => {
  const group = /^(.*?)\{(.*)\}\s*$/su.exec(path);
  const tidy = (raw: string): string =>
    firstWord(raw.replace(/\s+/gu, " "))
      .replace(/::\*$/u, "")
      .replace(/::self$/u, "")
      .replace(/::$/u, "");
  if (!group) return [tidy(path)];
  const prefix = (group[1] ?? "").replace(/\s+/gu, "");
  return (group[2] ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "" && !item.includes("{"))
    .map((item) => (item === "self" ? tidy(prefix) : tidy(prefix + item)));
};

const rustSpecifiers = (text: string): string[] => {
  const found: { index: number; spec: string }[] = [];
  for (const mod of text.matchAll(
    /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gmu,
  ))
    found.push({ index: mod.index, spec: `mod:${mod[1] ?? ""}` });
  for (const use of text.matchAll(
    /^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+((?:crate|super|self)::[^;]*);/gmu,
  ))
    for (const spec of expandRustUse(use[1] ?? ""))
      found.push({ index: use.index, spec });
  return found.sort((a, b) => a.index - b.index).map((item) => item.spec);
};

export const importSpecifiers = (
  language: InventionLanguage,
  text: string,
  options: { readonly valueOnly?: boolean } = {},
): string[] => {
  if (language === "python") return unique(pythonSpecifiers(text));
  if (language === "go") return unique(goSpecifiers(text));
  if (language === "rust") return unique(rustSpecifiers(text));
  if (language === "c") return cSpecifiers(text);
  return unique(
    [
      ...(options.valueOnly === true ? withoutTypeOnly(text) : text).matchAll(
        TS_SPECIFIER,
      ),
    ].map((match) => match[2] ?? ""),
  );
};

const dirOf = (path: string): string =>
  path.slice(0, Math.max(path.lastIndexOf("/"), 0));

const normalize = (segments: readonly string[]): string | null => {
  const out: string[] = [];
  for (const segment of segments) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (out.pop() === undefined) return null;
    } else out.push(segment);
  }
  return out.join("/");
};

const resolveFrom = (dir: string, ...rest: readonly string[]): string | null =>
  normalize([...dir.split("/"), ...rest.flatMap((part) => part.split("/"))]);

const TS_TWINS: Readonly<Record<string, string>> = {
  ".js": ".ts",
  ".jsx": ".tsx",
  ".mjs": ".mts",
  ".cjs": ".cts",
};

const tsCandidates = (fromFile: string, specifier: string): string[] => {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return [];
  const target = resolveFrom(dirOf(fromFile), specifier);
  if (target === null || target === "") return [];
  const dot = target.lastIndexOf(".");
  const ext = dot > target.lastIndexOf("/") ? target.slice(dot) : "";
  const twin = TS_TWINS[ext];
  if (twin) return [target, target.slice(0, dot) + twin];
  if (ext !== "") return [target];
  return [target, `${target}.ts`, `${target}.tsx`, `${target}/index.ts`];
};

const pythonCandidates = (fromFile: string, specifier: string): string[] => {
  const dots = /^\.*/u.exec(specifier)?.[0].length ?? 0;
  const names = specifier.slice(dots).split(".");
  const climb = dots === 0 ? [] : Array<string>(dots - 1).fill("..");
  const path = normalize([
    ...(dots === 0 ? [] : dirOf(fromFile).split("/")),
    ...climb,
    ...names,
  ]);
  if (path === null) return [];
  return path === "" ? ["__init__.py"] : [`${path}.py`, `${path}/__init__.py`];
};

const goCandidates = (
  specifier: string,
  goModule: string | undefined,
): string[] => {
  if (!goModule) return [];
  if (specifier === goModule) return ["dir:."];
  return specifier.startsWith(`${goModule}/`)
    ? [`dir:${specifier.slice(goModule.length + 1)}`]
    : [];
};

const moduleDirOf = (file: string): string => {
  const base = file.slice(file.lastIndexOf("/") + 1);
  if (["mod.rs", "lib.rs", "main.rs"].includes(base)) return dirOf(file);
  return resolveFrom(dirOf(file), base.replace(/\.rs$/u, "")) ?? "";
};

const rustFiles = (base: string, segments: readonly string[]): string[] =>
  segments.length === 0
    ? []
    : [
        `${[base, ...segments].filter(Boolean).join("/")}.rs`,
        `${[base, ...segments].filter(Boolean).join("/")}/mod.rs`,
      ];

const rustCandidates = (fromFile: string, specifier: string): string[] => {
  if (specifier.startsWith("mod:"))
    return rustFiles(moduleDirOf(fromFile), [specifier.slice(4)]);
  const [head, ...rest] = specifier.split("::");
  let base = head === "crate" ? "src" : moduleDirOf(fromFile);
  let tail = rest;
  if (head === "super") {
    base = dirOf(base);
    while (tail[0] === "super") {
      base = dirOf(base);
      tail = tail.slice(1);
    }
  }
  const out: string[] = [];
  for (let k = tail.length; k >= 1; k -= 1)
    out.push(...rustFiles(base, tail.slice(0, k)));
  return out;
};

export const candidatePaths = (
  language: InventionLanguage,
  fromFile: string,
  specifier: string,
  context: LanguageImportContext,
): string[] => {
  if (language === "python") return pythonCandidates(fromFile, specifier);
  if (language === "go") return goCandidates(specifier, context.goModule);
  if (language === "rust") return rustCandidates(fromFile, specifier);
  if (language === "c")
    return cCandidates(fromFile, specifier, context.driversIncluded);
  return tsCandidates(fromFile, specifier);
};
