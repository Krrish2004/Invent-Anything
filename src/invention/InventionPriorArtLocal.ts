import { readdir, readFile, stat } from "node:fs/promises";
import { basename, delimiter, join, resolve } from "node:path";

import type { InventionExistingSource } from "../domain/invention/inventionExistingSource.js";
import { loadPackageIndex } from "./InventionPackageIndex.js";
import { isPlainName } from "./InventionPinSupport.js";
import { readInventionReference } from "./InventionReferenceFile.js";

/** An existing-software candidate found without the network; its source is built only if it matches. */
export interface PriorArtCandidate {
  readonly name: string;
  readonly description?: string;
  readonly why: string;
  readonly local: boolean;
  readonly source: () =>
    | InventionExistingSource
    | Promise<InventionExistingSource | undefined>;
}

/** Where local candidates come from; tests replace these. */
export interface LocalSources {
  /** The PATH value to scan; defaults to `process.env.PATH`. */
  readonly path?: string;
  /** Absolute path of the local dpkg status file. */
  readonly aptStatusPath?: string;
}

const DPKG_STATUS = "/var/lib/dpkg/status";
const MAX_STATUS_BYTES = 16 * 1024 * 1024;

const descriptionOf = async (
  workspace: string,
  name: string,
): Promise<string | undefined> => {
  try {
    const text = await readFile(
      join(workspace, "node_modules", name, "package.json"),
      "utf8",
    );
    const { description } = JSON.parse(text) as { description?: unknown };
    return typeof description === "string" ? description : undefined;
  } catch {
    return undefined;
  }
};

const declaredCandidates = async (
  workspace: string,
): Promise<PriorArtCandidate[]> => {
  const index = await loadPackageIndex(workspace);
  return Promise.all(
    index.declared.map(async (item) => {
      const description =
        item.ecosystem === "npm"
          ? await descriptionOf(workspace, item.name)
          : undefined;
      return {
        name: item.name,
        ...(description === undefined ? {} : { description }),
        why: `declared in ${item.origin}`,
        local: true,
        source: (): InventionExistingSource => ({
          kind: "package",
          ecosystem: item.ecosystem,
          name: item.name,
          version: item.version,
        }),
      };
    }),
  );
};

const offersTools = (dir: string): boolean =>
  dir !== "" && basename(dir) !== "sbin";

const executable = async (path: string): Promise<boolean> => {
  const info = await stat(path).catch(() => undefined);
  if (info === undefined || !info.isFile()) return false;
  return process.platform === "win32"
    ? /\.(?:exe|com)$/iu.test(path)
    : (info.mode & 0o111) !== 0;
};

const toolSource = async (
  name: string,
  paths: readonly string[],
): Promise<InventionExistingSource | undefined> => {
  for (const path of paths)
    if (await executable(path))
      return {
        kind: "tool",
        name,
        version_command: [path, "--version"],
        version: "unknown",
      };
  return undefined;
};

const pathCandidates = async (path: string): Promise<PriorArtCandidate[]> => {
  const programs = new Map<string, string[]>();
  for (const dir of path.split(delimiter).filter(offersTools)) {
    try {
      for (const name of await readdir(dir)) {
        if (!isPlainName(name)) continue;
        const file = resolve(dir, name);
        const paths = programs.get(name);
        if (paths === undefined) programs.set(name, [file]);
        else paths.push(file);
      }
    } catch {
      // An unreadable PATH directory has no tools to offer.
    }
  }
  return [...programs].map(([name, paths]) => ({
    name,
    why: "executable on PATH; version unverified",
    local: true,
    source: () => toolSource(name, paths),
  }));
};

const aptCandidates = async (path: string): Promise<PriorArtCandidate[]> => {
  const read = await readInventionReference(
    path,
    "gather_invention_knowledge",
    MAX_STATUS_BYTES,
  );
  if (!read.ok) return [];
  return read.value.text.split(/\r?\n\r?\n/u).flatMap((paragraph) => {
    const installed = /^Status:[ \t]+\S+[ \t]+ok[ \t]+installed[ \t]*\r?$/mu;
    if (!installed.test(paragraph)) return [];
    const name = /^Package:[ \t]+(\S+)/mu.exec(paragraph)?.[1];
    const version = /^Version:[ \t]+(\S+)/mu.exec(paragraph)?.[1];
    if (!name || !version) return [];
    return [
      {
        name,
        why: "installed apt package",
        local: true,
        source: (): InventionExistingSource => ({
          kind: "package",
          ecosystem: "apt",
          name,
          version,
        }),
      },
    ];
  });
};

/** Declared packages, executables on PATH outside sbin folders and installed apt packages: no network. */
export const localCandidates = async (
  workspace: string,
  sources: LocalSources = {},
): Promise<PriorArtCandidate[]> => {
  const [declared, tools, apt] = await Promise.all([
    declaredCandidates(workspace),
    pathCandidates(sources.path ?? process.env.PATH ?? ""),
    aptCandidates(sources.aptStatusPath ?? DPKG_STATUS),
  ]);
  return [...declared, ...tools, ...apt];
};
