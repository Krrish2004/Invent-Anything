import { compositeKey } from "../domain/unicodeCodePointOrder.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { parse as parseToml } from "smol-toml";

export type PackageEcosystem = "npm" | "pypi" | "crates" | "go";

/** One package the workspace declares or locks, with the version to pin. */
export interface PackageVersion {
  readonly ecosystem: PackageEcosystem;
  readonly name: string;
  readonly version: string;
  /** The manifest or lock file the version came from. */
  readonly origin: string;
}

/** The workspace's packages by ecosystem: what is declared, and a lookup over declared and locked ones. */
export interface PackageIndex {
  readonly declared: readonly PackageVersion[];
  readonly find: (
    ecosystem: PackageEcosystem,
    name: string,
  ) => PackageVersion | undefined;
}

type Record_ = Readonly<Record<string, unknown>>;
interface Found {
  readonly declared: readonly PackageVersion[];
  readonly locked: readonly PackageVersion[];
}

const readText = async (
  workspace: string,
  name: string,
): Promise<string | null> => {
  try {
    return await readFile(join(workspace, name), "utf8");
  } catch {
    return null;
  }
};

const asRecord = (value: unknown): Record_ =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record_)
    : {};

const asList = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

const jsonOf = (text: string | null): Record_ => {
  try {
    return text === null ? {} : asRecord(JSON.parse(text));
  } catch {
    return {};
  }
};

const tomlOf = (text: string | null): Record_ => {
  try {
    return text === null ? {} : asRecord(parseToml(text));
  } catch {
    return {};
  }
};

/** The first version number in a range such as `^1.2.3` or `>=1.0,<2`; the trimmed range when it has none. */
export const rangeVersion = (range: string): string =>
  /\d[\w.+!-]*/u.exec(range)?.[0] ?? (range.trim() || "unknown");

/** The key two spellings of one package share: PyPI and crates.io fold case and separators. */
export const packageKey = (
  ecosystem: PackageEcosystem,
  name: string,
): string => {
  if (ecosystem === "pypi") return name.toLowerCase().replace(/[-_.]+/gu, "-");
  if (ecosystem === "crates") return name.toLowerCase().replace(/_/gu, "-");
  return name;
};

const entry = (
  ecosystem: PackageEcosystem,
  name: string,
  version: string,
  origin: string,
): PackageVersion => ({ ecosystem, name, version, origin });

const npmPackages = async (workspace: string): Promise<Found> => {
  const manifest = jsonOf(await readText(workspace, "package.json"));
  const lock = asRecord(
    jsonOf(await readText(workspace, "package-lock.json")).packages,
  );
  const locked: PackageVersion[] = [];
  for (const [path, value] of Object.entries(lock)) {
    const name = /^node_modules\/((?:@[^/]+\/)?[^/]+)$/u.exec(path)?.[1];
    const version = asRecord(value).version;
    if (name !== undefined && typeof version === "string")
      locked.push(entry("npm", name, version, "package-lock.json"));
  }
  const declared = ["dependencies", "devDependencies"].flatMap((section) =>
    Object.entries(asRecord(manifest[section])).map(([name, range]) =>
      entry("npm", name, rangeVersion(String(range)), "package.json"),
    ),
  );
  return { declared, locked };
};

const pep508 = (spec: string, origin: string): PackageVersion[] => {
  const match =
    /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*([^;#]*)/u.exec(spec);
  if (match === null || match[1] === undefined) return [];
  const pinned = /==\s*([^\s,;]+)/u.exec(match[2] ?? "")?.[1];
  return [
    entry("pypi", match[1], pinned ?? rangeVersion(match[2] ?? ""), origin),
  ];
};

const poetryTables = (poetry: Record_): Record_[] => [
  asRecord(poetry.dependencies),
  asRecord(poetry["dev-dependencies"]),
  ...Object.values(asRecord(poetry.group)).map((group) =>
    asRecord(asRecord(group).dependencies),
  ),
];

const pypiPackages = async (workspace: string): Promise<Found> => {
  const pyproject = tomlOf(await readText(workspace, "pyproject.toml"));
  const project = asRecord(pyproject.project);
  const poetry = asRecord(asRecord(pyproject.tool).poetry);
  const declared = [
    ...asList(project.dependencies),
    ...Object.values(asRecord(project["optional-dependencies"])).flatMap(
      asList,
    ),
  ].flatMap((spec) => pep508(String(spec), "pyproject.toml"));
  for (const table of poetryTables(poetry))
    for (const [name, value] of Object.entries(table)) {
      if (name === "python") continue;
      const range = typeof value === "string" ? value : asRecord(value).version;
      if (typeof range === "string")
        declared.push(
          entry("pypi", name, rangeVersion(range), "pyproject.toml"),
        );
    }
  const requirements = await readText(workspace, "requirements.txt");
  for (const line of requirements?.split(/\r?\n/u) ?? [])
    if (!/^\s*(?:[#-]|$)/u.test(line) && !line.includes("://"))
      declared.push(...pep508(line, "requirements.txt"));
  const locked = asList(
    tomlOf(await readText(workspace, "poetry.lock")).package,
  ).flatMap((item) => {
    const { name, version } = asRecord(item);
    return typeof name === "string" && typeof version === "string"
      ? [entry("pypi", name, version, "poetry.lock")]
      : [];
  });
  return { declared, locked };
};

const cargoTables = (cargo: Record_): Record_[] => {
  const kinds = ["dependencies", "dev-dependencies", "build-dependencies"];
  const targets = Object.values(asRecord(cargo.target)).map(asRecord);
  return [cargo, asRecord(cargo.workspace), ...targets]
    .flatMap((holder) => kinds.map((kind) => asRecord(holder[kind])))
    .concat(asRecord(asRecord(cargo.workspace).dependencies));
};

const cratesPackages = async (workspace: string): Promise<Found> => {
  const cargo = tomlOf(await readText(workspace, "Cargo.toml"));
  const declared: PackageVersion[] = [];
  for (const table of cargoTables(cargo))
    for (const [name, value] of Object.entries(table)) {
      const range = typeof value === "string" ? value : asRecord(value).version;
      if (typeof range === "string")
        declared.push(entry("crates", name, rangeVersion(range), "Cargo.toml"));
    }
  const locked = asList(
    tomlOf(await readText(workspace, "Cargo.lock")).package,
  ).flatMap((item) => {
    const { name, version, source } = asRecord(item);
    // A lock entry with no source is a crate of this workspace, not an external one.
    return typeof name === "string" &&
      typeof version === "string" &&
      typeof source === "string"
      ? [entry("crates", name, version, "Cargo.lock")]
      : [];
  });
  return { declared, locked };
};

const goPackages = async (workspace: string): Promise<Found> => {
  const text = (await readText(workspace, "go.mod")) ?? "";
  const lines = [...text.matchAll(/^\s*require\s*\(([^)]*)\)/gmu)].flatMap(
    (block) => (block[1] ?? "").split("\n"),
  );
  for (const single of text.matchAll(/^\s*require\s+([^(\s][^\n]*)$/gmu))
    lines.push(single[1] ?? "");
  const declared = lines.flatMap((line) => {
    const [name, version] = line
      .replace(/\/\/.*$/u, "")
      .trim()
      .split(/\s+/u);
    return name && version ? [entry("go", name, version, "go.mod")] : [];
  });
  return { declared, locked: [] };
};

/** Reads the workspace's manifests and lock files; a lock file's version wins over a declared range. */
export const loadPackageIndex = async (
  workspace: string,
): Promise<PackageIndex> => {
  const found = await Promise.all([
    npmPackages(workspace),
    pypiPackages(workspace),
    cratesPackages(workspace),
    goPackages(workspace),
  ]);
  const byKey = new Map<string, PackageVersion>();
  const keyOf = (item: PackageVersion): string =>
    compositeKey([item.ecosystem, packageKey(item.ecosystem, item.name)]);
  for (const item of found.flatMap((f) => f.declared))
    byKey.set(keyOf(item), item);
  for (const item of found.flatMap((f) => f.locked))
    byKey.set(keyOf(item), item);
  const declared = found
    .flatMap((f) => f.declared)
    .map((item) => {
      const locked = byKey.get(keyOf(item));
      return locked === undefined || locked.origin === item.origin
        ? item
        : { ...item, version: locked.version, origin: item.origin };
    });
  return {
    declared,
    find: (ecosystem, name) =>
      byKey.get(compositeKey([ecosystem, packageKey(ecosystem, name)])),
  };
};
