import { join } from "node:path";
import type { InventionClaim } from "../../../src/domain/invention/inventionClaims.js";
import {
  INVENTION_LEDGER_FORMAT,
  type InventionLedger,
} from "../../../src/domain/invention/inventionLedger.js";
import { asNestedSource } from "../../../src/domain/invention/inventionNested.js";
import { nestedDigest } from "../../../src/domain/invention/inventionNestedDigest.js";
import type { InventionProgressEvent } from "../../../src/domain/invention/inventionProgressEvents.js";
import { ok } from "../../../src/domain/result.js";
import type { InventionBuildProbe } from "../../../src/application/invention/InventionBuildWorkflow.js";
import type { InventionServiceContext } from "../../../src/application/invention/InventionLedgerCommits.js";
import type { InventionLinkedLedgerPorts } from "../../../src/application/invention/InventionLinkedLedgerPorts.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
  type InventionWorkspaceConfig,
} from "../../../src/application/invention/InventionServiceSupport.js";

/** The parent workspace of the nested fixtures. */
export const PARENT = "/work/parent";

/** The folder of the nested invention `path` of the parent, as the fakes key it. */
export const childOf = (path: string): string => join(PARENT, path);

/** The sha256 the fake probe measures for every file. */
export const ON_DISK = "a".repeat(64);
const PASS = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};
const sources = [{ basis: "derived", reference: "r" }];
const knowledge = { what_it_is: "x", what_it_does: "y", sources };

/** The decision and the build of one node of a fixture ledger, as plain data. */
interface Part {
  readonly decision: object | null;
  readonly build?: object;
}

/** An atomic fact: complete as soon as it is decided. */
export const FACT: Part = {
  decision: { kind: "atomic_fact", statement: "holds", sources },
};

/** A node with knowledge and no decision yet, which keeps the decomposition open. */
export const UNDECIDED: Part = { decision: null };

/** A nested leaf for the folder; `pinned` gives it the passing build of a pin with that digest. */
export const nestedLeaf = (
  path: string,
  options: {
    readonly runner?: "node" | "python" | "c" | "kernel";
    readonly pinned?: string;
  } = {},
): Part => {
  const { runner, pinned } = options;
  const source = {
    kind: "invention",
    path,
    ...(runner !== undefined && { runner }),
  };
  return {
    decision: {
      kind: "buildable",
      interface: `${path}/src/api.h declares the entry points.`,
      approach: "A nested invention.",
      test_plan: "Its own tests.",
      estimated_loc: 100,
      depends_on: [],
      existing: { source },
    },
    ...(pinned !== undefined && {
      build: {
        build_id: 2,
        passed: true,
        attempts: 1,
        files: [],
        test_files: [],
        loc: 0,
        test_command: ["ia-pin", "invention", path],
        exit_code: 0,
        duration_ms: 1,
        upstream_build_ids: [],
        interface_digest: pinned,
        interface_id: 2,
        pin: { digest: pinned, detail: `nested invention in ${path}` },
      },
    }),
  };
};

const nodeOf = (node_id: string, title: string, part: Part) => ({
  node_id,
  title,
  goal: `Goal of ${title}.`,
  knowledge,
  decision: part.decision,
  build: part.build ?? null,
});

/**
 * A parent ledger: the root is a split with no integration test over the parts 1.1 and 1.2.
 * Plain data cast to the ledger type: it type-checks before the source union knows the kind
 * `invention`, and it fits the ledger schema once it does.
 */
export const parentLedger = (left: Part, right = FACT): InventionLedger => {
  const split = { kind: "split", glue: "join", integration: "none" };
  return {
    format: INVENTION_LEDGER_FORMAT,
    version: 1,
    name: "Kernel",
    revision: 5,
    nodes: {
      "1": nodeOf("1", "Kernel", { decision: split }),
      "1.1": nodeOf("1.1", "Memory manager", left),
      "1.2": nodeOf("1.2", "File system", right),
    },
  } as unknown as InventionLedger;
};

/**
 * In-memory workspaces for nested inventions: one store and one probe serve every folder, each
 * call keyed by its workspace argument. `reads` and `writes` list the workspaces whose ledger went
 * through the store, `pins` the folders whose pin was asked and `folders` the folders the probe
 * made. A folder in `changed` has files that differ from its ledger, so its pin has no digest.
 * `briefs` is keyed by the path of the brief file. `probe` adds or replaces probe members, such as
 * a scripted `runTest`; `linked: false` leaves out the two linked-ledger ports.
 */
export const nestedWorkspaces = (
  options: {
    readonly probe?: Partial<InventionBuildProbe & InventionLinkedLedgerPorts>;
    readonly linked?: boolean;
  } = {},
) => {
  const ledgers = new Map<string, InventionLedger>();
  const configs = new Map<string, InventionWorkspaceConfig>();
  const claims = new Map<string, readonly InventionClaim[]>();
  const briefs = new Map<string, string[]>();
  const events: InventionProgressEvent[] = [];
  const reads: string[] = [];
  const writes: string[] = [];
  const pins: string[] = [];
  const folders = new Set<string>();
  const changed = new Set<string>();
  const store: InventionLedgerStore = {
    read: async (workspace) => {
      reads.push(workspace);
      return ok(ledgers.get(workspace) ?? null);
    },
    write: async (workspace, ledger) => {
      writes.push(workspace);
      ledgers.set(workspace, ledger);
      return ok(null);
    },
    readConfig: async (workspace) => ok(configs.get(workspace) ?? {}),
    writeConfig: async (workspace, config) => {
      configs.set(workspace, config);
      return ok(null);
    },
    readClaims: async (workspace) => ok(claims.get(workspace) ?? []),
    writeClaims: async (workspace, next) => {
      claims.set(workspace, [...next]);
      return ok(null);
    },
    writeBrief: async (workspace, nodeId, text) => {
      const path = join(workspace, ".ia", "briefs", `${nodeId}.md`);
      briefs.set(path, [...(briefs.get(path) ?? []), text]);
      return ok(path);
    },
  };
  const linked: InventionLinkedLedgerPorts = {
    readLinkedLedger: async (workspace) => ok(ledgers.get(workspace) ?? null),
    nestedWorkspace: async (workspace, path, _operation, create = false) => {
      const child = join(workspace, path);
      if (create) folders.add(child);
      return ok(folders.has(child) || ledgers.has(child) ? child : null);
    },
  };
  const probe: InventionBuildProbe & InventionLinkedLedgerPorts = {
    measure: async (_workspace, paths) =>
      ok(paths.map((path) => ({ path, sha256: ON_DISK, loc: 5 }))),
    runTest: async () => ok(PASS),
    // The pin of a nested source, answered from the child's ledger in memory.
    pinOf: async (workspace, source) => {
      const folder = asNestedSource(source)?.path ?? "";
      const child = join(workspace, folder);
      pins.push(child);
      const ledger = changed.has(child) ? undefined : ledgers.get(child);
      const digest = ledger === undefined ? null : nestedDigest(ledger);
      return ok(
        digest === null
          ? { detail: `the invention in ${folder} has no pin now.` }
          : { digest, detail: `nested invention in ${folder}` },
      );
    },
    ...(options.linked !== false && linked),
    ...options.probe,
  };
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
    progress: (event) => events.push(event),
  };
  return {
    context,
    store,
    probe,
    ledgers,
    configs,
    claims,
    briefs,
    events,
    reads,
    writes,
    pins,
    folders,
    changed,
  };
};
