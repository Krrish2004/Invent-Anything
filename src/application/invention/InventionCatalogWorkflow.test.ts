import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionCatalogEntry } from "../../domain/invention/inventionCatalog.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import {
  publishInWorkspace,
  searchInCatalog,
} from "./InventionCatalogWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const WS = "/work/space";
const CATALOG = "/cat/log.json";
const NOW = "2026-02-03T04:05:06.000Z";
const LATER = "2026-03-04T05:06:07.000Z";
const digest = (character: string) => character.repeat(64);

const fresh = startInvention("Thing", "goal");
const knowledge = {
  what_it_is: "x",
  what_it_does: "y",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const leaf = {
  ...fresh.nodes["1"]!,
  title: "Order book",
  knowledge,
  decision: {
    kind: "buildable" as const,
    interface: "match orders",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
  },
  build: {
    build_id: 1,
    passed: true,
    attempts: 1,
    files: [{ path: "book.ts", sha256: digest("a"), loc: 5 }],
    test_files: [],
    loc: 5,
    test_command: ["true"],
    exit_code: 0,
    duration_ms: 1,
    upstream_build_ids: [],
  },
};
const built: InventionLedger = { ...fresh, nodes: { "1": leaf } };
const DISK: Record<string, string> = { "book.ts": digest("a") };
const ZOD = {
  kind: "package",
  ecosystem: "npm",
  name: "zod",
  version: "4.0.0",
} as const;

/** A root split over the order book leaf (1.1) and one more leaf (1.2). */
const pair = (second: InventionNode): InventionLedger => ({
  ...fresh,
  nodes: {
    "1": {
      ...fresh.nodes["1"]!,
      knowledge,
      decision: { kind: "split", glue: "g" },
    },
    "1.1": { ...leaf, node_id: "1.1" },
    "1.2": second,
  },
});
const parser: InventionNode = {
  ...leaf,
  node_id: "1.2",
  title: "Parser",
  build: {
    ...leaf.build,
    files: [{ path: "parse.ts", sha256: digest("b"), loc: 5 }],
  },
};

/** A probe that measures the digests given; a path not listed is missing. */
const probeOver = (disk: Record<string, string>): InventionBuildProbe => ({
  measure: async (_workspace, paths) =>
    ok(
      paths.flatMap((path) =>
        Object.hasOwn(disk, path)
          ? [{ path, sha256: disk[path] ?? "", loc: 5 }]
          : [],
      ),
    ),
  runTest: async () => err(new AnalysisInputError("unused")),
});

const setup = (ledger: InventionLedger | null = built, disk = DISK) => {
  const appendCatalog = vi.fn(
    async (_c: string, _e: readonly InventionCatalogEntry[], _o: string) =>
      ok(null),
  );
  const store: InventionLedgerStore = {
    read: async () => ok(ledger),
    write: async () => ok(null),
    appendCatalog,
  };
  const context: InventionServiceContext = {
    store,
    probe: probeOver(disk),
    queue: new WorkspaceQueue(),
  };
  return { context, store, appendCatalog };
};

/** The setup over a store that keeps one catalog in memory, as the adapter keeps one file. */
const withCatalog = (ledger: InventionLedger = built, disk = DISK) => {
  const { context } = setup(ledger, disk);
  const lines: InventionCatalogEntry[] = [];
  const readCatalog = vi.fn(async (_c: string, _o: string) => ok([...lines]));
  const store: InventionLedgerStore = {
    ...context.store,
    appendCatalog: async (_catalog, entries) => {
      lines.push(...entries);
      return ok(null);
    },
    readCatalog,
  };
  return { context: { ...context, store }, lines, readCatalog };
};
const publish = { workspace: WS, catalog: CATALOG };

describe("publishInWorkspace", () => {
  it("appends entries for complete leaves and reports the count", async () => {
    const { context, appendCatalog } = setup();
    const result = await publishInWorkspace(context, publish, () => NOW);
    expect(result.ok && result.value.published).toBe(1);
    expect(result.ok && result.value.name).toBe("Thing");
    expect(result.ok && result.value.limitations).toBeUndefined();
    const [catalog, entries, operation] = appendCatalog.mock.calls[0]!;
    expect(catalog).toBe(CATALOG);
    expect(operation).toBe("publish_invention");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      workspace: WS,
      node_id: "1",
      published_at: NOW,
    });
  });

  it("publishes zero without touching the catalog when no leaf is complete", async () => {
    const blank = { ...built, nodes: { "1": { ...leaf, knowledge: null } } };
    for (const ledger of [fresh, blank]) {
      const { context, store, appendCatalog } = setup(ledger);
      const readCatalog = vi.fn(async () => ok([]));
      const reading = { ...context, store: { ...store, readCatalog } };
      const result = await publishInWorkspace(reading, publish, () => NOW);
      expect(result.ok && result.value.published).toBe(0);
      expect(appendCatalog).not.toHaveBeenCalled();
      expect(readCatalog).not.toHaveBeenCalled();
    }
  });

  it("refuses a store without appendCatalog", async () => {
    const { context, store } = setup();
    const { appendCatalog: _unused, ...plain } = store;
    const bare = { ...context, store: plain };
    const result = await publishInWorkspace(bare, publish);
    expect(result.ok).toBe(false);
    const error = result.ok ? undefined : result.error;
    expect(error).toBeInstanceOf(AnalysisInputError);
    expect((error as AnalysisInputError).issues?.[0]?.path).toEqual([
      "catalog",
    ]);
  });

  it("refuses a workspace with no invention and passes append failures on", async () => {
    expect((await publishInWorkspace(setup(null).context, publish)).ok).toBe(
      false,
    );
    const { context, store } = setup();
    const failure = new AnalysisInputError("x", { userMessage: "disk" });
    const failing = {
      ...context,
      store: { ...store, appendCatalog: async () => err(failure) },
    };
    const result = await publishInWorkspace(failing, publish);
    expect(result.ok ? undefined : result.error).toBe(failure);
  });
});

describe("publishInWorkspace against the catalog", () => {
  it("appends nothing on a second publish and reports 0", async () => {
    const { context, lines, readCatalog } = withCatalog();
    const first = await publishInWorkspace(context, publish, () => NOW);
    expect(first.ok && first.value.published).toBe(1);
    expect(readCatalog).toHaveBeenCalledWith(CATALOG, "publish_invention");
    const second = await publishInWorkspace(context, publish, () => LATER);
    expect(second.ok && second.value.published).toBe(0);
    expect(second.ok && second.value.limitations).toBeUndefined();
    expect(lines.map((line) => line.published_at)).toEqual([NOW]);
  });

  it("appends a leaf again once it was rebuilt with other file content", async () => {
    const { context, lines } = withCatalog();
    await publishInWorkspace(context, publish, () => NOW);
    const files = [{ path: "book.ts", sha256: digest("b"), loc: 5 }];
    const build = { ...leaf.build, build_id: 2, files };
    const rebuilt: InventionLedger = {
      ...fresh,
      nodes: { "1": { ...leaf, build } },
    };
    const after = {
      ...context,
      store: { ...context.store, read: async () => ok(rebuilt) },
      probe: probeOver({ "book.ts": digest("b") }),
    };
    const again = await publishInWorkspace(after, publish, () => LATER);
    expect(again.ok && again.value.published).toBe(1);
    expect(lines.map((line) => line.published_at)).toEqual([NOW, LATER]);
    expect(new Set(lines.map((line) => line.entry_id)).size).toBe(2);
  });

  it("appends only the leaf the catalog does not hold yet", async () => {
    const disk = { ...DISK, "parse.ts": digest("b") };
    // First the parser still needs knowledge, so only the order book is new.
    const half = pair({ ...parser, knowledge: null });
    const { context, lines } = withCatalog(half, disk);
    const first = await publishInWorkspace(context, publish, () => NOW);
    expect(first.ok && first.value.published).toBe(1);
    const whole = {
      ...context,
      store: { ...context.store, read: async () => ok(pair(parser)) },
    };
    const second = await publishInWorkspace(whole, publish, () => LATER);
    expect(second.ok && second.value.published).toBe(1);
    expect(lines.map((line) => [line.node_id, line.published_at])).toEqual([
      ["1.1", NOW],
      ["1.2", LATER],
    ]);
  });

  it("returns the read error and appends nothing when the catalog cannot be read", async () => {
    const { context, store, appendCatalog } = setup();
    const failure = new AnalysisInputError("x", { userMessage: "too large" });
    const unreadable = {
      ...context,
      store: { ...store, readCatalog: async () => err(failure) },
    };
    const result = await publishInWorkspace(unreadable, publish);
    expect(result.ok ? undefined : result.error).toBe(failure);
    expect(appendCatalog).not.toHaveBeenCalled();
  });
});

describe("publishInWorkspace against the disk", () => {
  it("leaves out a leaf whose file changed on disk and says so in one line", async () => {
    const disk = { ...DISK, "parse.ts": digest("f") };
    const { context, lines } = withCatalog(pair(parser), disk);
    const result = await publishInWorkspace(context, publish, () => NOW);
    if (!result.ok) throw result.error;
    expect(result.value.published).toBe(1);
    expect(lines.map((line) => line.node_id)).toEqual(["1.1"]);
    expect(result.value.limitations).toEqual([
      "1 complete leaf was left out because its recorded files changed on disk since the build (1.2). Run reverify_invention on the workspace, then publish again.",
    ]);
  });

  it("publishes the leaf once its file measures as recorded again", async () => {
    const disk = { ...DISK, "parse.ts": digest("b") };
    const { context, lines } = withCatalog(pair(parser), disk);
    const result = await publishInWorkspace(context, publish, () => NOW);
    expect(result.ok && result.value.published).toBe(2);
    expect(result.ok && result.value.limitations).toBeUndefined();
    expect(lines.map((line) => line.node_id)).toEqual(["1.1", "1.2"]);
  });

  it("does not publish a leaf that pins existing software", async () => {
    const pinned: InventionNode = {
      ...parser,
      title: "Zod",
      decision: { ...leaf.decision, existing: { source: ZOD } },
      build: {
        ...leaf.build,
        files: [],
        loc: 0,
        pin: { digest: digest("c"), detail: "zod 4.0.0" },
      },
    };
    const { context, lines } = withCatalog(pair(pinned));
    const result = await publishInWorkspace(context, publish, () => NOW);
    expect(result.ok && result.value.published).toBe(1);
    expect(result.ok && result.value.limitations).toBeUndefined();
    expect(lines.map((line) => line.node_id)).toEqual(["1.1"]);
  });

  it("names five changed leaves and counts the rest", async () => {
    // A root over three levels of splits: seven splits and eight leaves.
    const below = (ids: string[]) =>
      ids.flatMap((id) => [`${id}.1`, `${id}.2`]);
    const upper = below(["1"]);
    const lower = below(upper);
    const split = pair(parser).nodes["1"]!;
    const splitIds = ["1", ...upper, ...lower];
    const splits = splitIds.map((id) => ({ ...split, node_id: id }));
    const leaves = below(lower).map((id) => ({ ...leaf, node_id: id }));
    const wide: InventionLedger = {
      ...fresh,
      nodes: Object.fromEntries(
        [...splits, ...leaves].map((node) => [node.node_id, node]),
      ),
    };
    // Nothing is on the disk, so all eight leaves measure as changed.
    const { context, lines, readCatalog } = withCatalog(wide, {});
    const result = await publishInWorkspace(context, publish, () => NOW);
    if (!result.ok) throw result.error;
    expect(result.value.published).toBe(0);
    expect(lines).toEqual([]);
    expect(readCatalog).toHaveBeenCalledTimes(1);
    expect(result.value.limitations).toHaveLength(1);
    expect(result.value.limitations?.[0]).toContain(
      "8 complete leaves were left out because their recorded files changed on disk since the build (1.1.1.1, 1.1.1.2, 1.1.2.1, 1.1.2.2, 1.2.1.1 and 3 more).",
    );
  });
});

describe("searchInCatalog", () => {
  const entry = (title: string): InventionCatalogEntry => ({
    entry_id: title.length.toString(16).padStart(64, "0"),
    invention: "Thing",
    node_id: "1",
    title,
    goal: "g",
    interface: "i",
    files: [],
    test_command: ["true"],
    workspace: WS,
    published_at: NOW,
  });
  const search = { catalog: CATALOG, query: "order", limit: 10 };

  it("returns the matching entries in a ledger-free result", async () => {
    const { context, store } = setup();
    const readCatalog = vi.fn(async () =>
      ok([entry("Order book"), entry("Parser")]),
    );
    const result = await searchInCatalog(
      { ...context, store: { ...store, readCatalog } },
      search,
    );
    expect(
      result.ok && result.value.catalog_matches.map((m) => m.title),
    ).toEqual(["Order book"]);
    expect(readCatalog).toHaveBeenCalledWith(
      CATALOG,
      "search_invention_catalog",
    );
  });

  it("honors the limit and refuses a store without readCatalog", async () => {
    const { context, store } = setup();
    const readCatalog = async () => ok([entry("Order a"), entry("Order bb")]);
    const limited = await searchInCatalog(
      { ...context, store: { ...store, readCatalog } },
      { ...search, limit: 1 },
    );
    expect(limited.ok && limited.value.catalog_matches).toHaveLength(1);
    const refused = await searchInCatalog(context, search);
    expect(refused.ok).toBe(false);
    expect(refused.ok ? undefined : refused.error).toBeInstanceOf(
      AnalysisInputError,
    );
  });
});
