import { createHash } from "node:crypto";
import type { InventionEvent } from "../../../src/domain/invention/inventionEvents.js";
import type { InventionLedger } from "../../../src/domain/invention/inventionLedger.js";
import { ok } from "../../../src/domain/result.js";
import type { InventionBuildProbe } from "../../../src/application/invention/InventionBuildWorkflow.js";
import type { InventionImportedPackage } from "../../../src/application/invention/InventionExistingPorts.js";
import type { InventionServiceContext } from "../../../src/application/invention/InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
  type InventionWorkspaceConfig,
} from "../../../src/application/invention/InventionServiceSupport.js";
import { seededRandom } from "./commandFuzz.js";

export const SYNTHETIC_WORKSPACE = "/work/synthetic";
/** The spill limit: a file over this many lines cannot be one leaf. */
export const SPILL_LIMIT = 240;
const PACKAGE_POOL = Array.from({ length: 20 }, (_, i) => ({
  name: `pkg-${String.fromCharCode(97 + i)}`,
  version: `${1 + (i % 4)}.${i}.0`,
}));
const ROOT_IMPORTS = 80;
const TEST_LOC = 30;
const passRun = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};

const sha = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

/** Options that bend the generator: cap sizes, or test every file. */
export interface SyntheticOptions {
  readonly maxLines?: number;
  readonly allTested?: boolean;
}

type Layout = {
  readonly files: string[];
  readonly sizes: Map<string, number>;
  readonly deps: Map<string, string[]>;
  readonly packages: Map<string, InventionImportedPackage[]>;
  readonly untested: Set<string>;
};

const testOf = (file: string): string => file.replace(/\.ts$/u, ".test.ts");

const layoutOf = (
  seed: number,
  count: number,
  options: SyntheticOptions,
): Layout => {
  const rand = seededRandom(seed);
  const between = (lo: number, hi: number): number =>
    lo + Math.floor(rand() * (hi - lo + 1));
  const dirs = Math.max(1, Math.ceil(count / 8));
  const files = Array.from(
    { length: count },
    (_, i) => `src/m${i % dirs}/f${Math.floor(i / dirs)}.ts`,
  );
  const root = files[count - 1] as string;
  const hubs = files.slice(0, Math.min(3, count - 1));
  const sizes = new Map<string, number>();
  const deps = new Map<string, string[]>();
  const packages = new Map<string, InventionImportedPackage[]>();
  const untested = new Set<string>();
  const cap = options.maxLines ?? 300;
  for (const [i, file] of files.entries()) {
    const big = file !== root && rand() < 0.03;
    const raw = big ? between(SPILL_LIMIT + 1, 300) : between(5, 240);
    sizes.set(file, file === root ? Math.min(raw, 200) : Math.min(raw, cap));
    const earlier = files.slice(0, i);
    const chosen = new Set<string>();
    if (file === root) {
      // A composition root imports whole directories, so the 80 files share a path prefix.
      for (const f of [...earlier].sort().slice(0, ROOT_IMPORTS)) chosen.add(f);
    } else if (earlier.length > 0) {
      for (let n = between(0, 3); n > 0; n -= 1)
        chosen.add(earlier[between(0, earlier.length - 1)] as string);
      for (const hub of hubs)
        if (hub !== file && i > 3 && rand() < 0.3) chosen.add(hub);
    }
    deps.set(file, [...chosen].slice(0, file === root ? ROOT_IMPORTS : 6));
    if (rand() < 0.1) {
      const picks = new Set<number>();
      for (let n = between(1, 3); n > 0; n -= 1) picks.add(between(0, 19));
      packages.set(
        file,
        [...picks].map((p) => ({
          ecosystem: "npm" as const,
          ...(PACKAGE_POOL[p] as (typeof PACKAGE_POOL)[number]),
        })),
      );
    }
    if (file !== root && !options.allTested && rand() < 0.1) untested.add(file);
  }
  return { files, sizes, deps, packages, untested };
};

const probeOf = (layout: Layout, versions: Map<string, number>) => {
  const sourceOf = (path: string): string | undefined =>
    layout.files.find((f) => testOf(f) === path);
  const tests = layout.files.filter((f) => !layout.untested.has(f)).map(testOf);
  return {
    measure: async (_ws: string, paths: readonly string[]) =>
      ok(
        paths.map((path) => ({
          path,
          sha256: sha(`${path}:${versions.get(path) ?? 0}`),
          loc: layout.sizes.get(path) ?? TEST_LOC,
        })),
      ),
    imports: async (_ws: string, paths: readonly string[]) =>
      ok(
        new Map(
          paths.map((p) => [
            p,
            layout.deps.get(p) ?? [sourceOf(p)].filter((s) => s !== undefined),
          ]),
        ),
      ),
    listTests: async () => ok(tests),
    describeSource: async (_ws: string, paths: readonly string[]) =>
      ok(
        paths.map((path) => ({
          path,
          doc: `Synthetic module ${path}.`,
          exports: [
            { signature: `run_${sha(path).slice(0, 8)}(): void`, doc: "Run." },
          ],
          imports: [],
        })),
      ),
    runTest: async () => ok(passRun),
    packageImports: async (_ws: string, files: readonly string[]) =>
      ok(
        new Map(
          files.flatMap((f) => {
            const found = layout.packages.get(f);
            return found === undefined ? [] : [[f, found] as const];
          }),
        ),
      ),
    pinOf: async (
      _ws: string,
      source: { kind: string; name?: string; version?: string },
    ) => {
      const known = PACKAGE_POOL.some((p) => p.name === source.name);
      return ok(
        known
          ? {
              digest: sha(`${source.name}@${source.version}`),
              detail: "synthetic lock entry",
            }
          : { detail: `${source.name} is not in the synthetic lockfile` },
      );
    },
    runnerFacts: async () =>
      ok({ packageJson: { devDependencies: { vitest: "1" } }, files: [] }),
  } as unknown as InventionBuildProbe;
};

/**
 * A seeded in-memory workspace for scale tests: `fileCount` files in a
 * layered acyclic import graph (a few hubs, one composition root importing 80
 * files), about 3% oversized, 10% importing external npm packages and 10%
 * untested; fake probe ports and an in-memory ledger store that keeps events.
 */
export const syntheticWorkspace = (
  seed: number,
  fileCount: number,
  options: SyntheticOptions = {},
) => {
  const layout = layoutOf(seed, fileCount, options);
  const versions = new Map<string, number>();
  const ledgers = new Map<string, InventionLedger>();
  const events: InventionEvent[] = [];
  let config: InventionWorkspaceConfig = {
    test_runner: { command: ["run-tests"] },
  };
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write: async (ws, ledger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    appendEvent: async (_ws, event) => {
      events.push(event);
      return ok(null);
    },
    readConfig: async () => ok(config),
    writeConfig: async (_ws, next) => {
      config = next;
      return ok(null);
    },
  };
  const probe = probeOf(layout, versions);
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  const oversized = layout.files.filter(
    (f) => (layout.sizes.get(f) ?? 0) > SPILL_LIMIT,
  );
  return {
    files: layout.files,
    probe,
    store,
    context,
    events,
    ledgers,
    versions,
    root: layout.files[fileCount - 1] as string,
    oversized,
    untested: [...layout.untested],
    packages: [
      ...new Set([...layout.packages.values()].flat().map((p) => p.name)),
    ],
    sizes: layout.sizes,
    deps: layout.deps,
  };
};
