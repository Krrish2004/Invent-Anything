import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { subtreeDigest } from "../../domain/invention/inventionMount.js";
import { err, ok } from "../../domain/result.js";
import { checkMount, mountDrifted } from "./InventionBuildMount.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";

const OTHER = "/other";
const knowledge = {
  what_it_is: "x",
  what_it_does: "y",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const sha = "a".repeat(64);
const decision = {
  kind: "buildable" as const,
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 5,
  depends_on: [],
};
const mounted = (built: boolean): InventionNode => ({
  node_id: "1",
  title: "m",
  goal: "g",
  knowledge,
  decision,
  build: built
    ? {
        build_id: 1,
        passed: true,
        attempts: 1,
        files: [{ path: "m.ts", sha256: sha, loc: 5 }],
        test_files: [],
        loc: 5,
        test_command: ["true"],
        exit_code: 0,
        duration_ms: 1,
        upstream_build_ids: [],
      }
    : null,
});
const ledgerOf = (node: InventionNode): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "other",
  revision: 1,
  nodes: { "1": node },
});
const mine = (digest: string): InventionLedger =>
  ledgerOf({
    ...mounted(false),
    decision: {
      ...decision,
      mounts: { workspace: OTHER, node_id: "1", digest },
    },
  });

const run = async (
  other: InventionLedger | null,
  digest: string,
  onDisk = sha,
  exists = true,
) => {
  const measure = vi.fn(async (_ws: string, paths: readonly string[]) =>
    ok(exists ? paths.map((path) => ({ path, sha256: onDisk, loc: 5 })) : []),
  );
  const probe = { measure, runTest: vi.fn() } as unknown as InventionBuildProbe;
  const read = vi.fn(async () => ok(other));
  const result = await checkMount(read, probe, mine(digest), "1");
  return { result, measure, read };
};
const good = () => subtreeDigest(ledgerOf(mounted(true)), "1") as string;
const message = (result: { ok: boolean; error?: unknown }) =>
  result.ok
    ? ""
    : (() => {
        const { rule, message: text } = result.error as {
          rule: string;
          message: string;
        };
        return `${rule}: ${text}`;
      })();

describe("checkMount", () => {
  it("returns undefined when the node mounts nothing", async () => {
    const plain = ledgerOf(mounted(false));
    const result = await checkMount(vi.fn(), {} as never, plain, "1");
    expect(result).toEqual({ ok: true, value: undefined });
  });

  it("accepts a matching mount and reports its origin", async () => {
    const { result, measure, read } = await run(
      ledgerOf(mounted(true)),
      good(),
    );
    expect(result).toEqual({
      ok: true,
      value: { workspace: OTHER, node_id: "1" },
    });
    expect(read).toHaveBeenCalledWith(OTHER, "submit_invention_build");
    expect(measure).toHaveBeenCalledWith(
      OTHER,
      ["m.ts"],
      "submit_invention_build",
    );
  });

  it("refuses a changed digest pin with mount_drift", async () => {
    const { result } = await run(ledgerOf(mounted(true)), "c".repeat(64));
    expect(message(result)).toContain("mount_drift");
  });

  it("refuses an incomplete mounted node", async () => {
    const { result } = await run(ledgerOf(mounted(false)), good());
    expect(message(result)).toContain("mount_drift");
  });

  it("names the workspace when its ledger is missing", async () => {
    const { result } = await run(null, good());
    expect(message(result)).toContain(OTHER);
    expect(message(result)).toContain("mount_drift");
  });

  it("refuses a file changed on disk", async () => {
    const { result } = await run(
      ledgerOf(mounted(true)),
      good(),
      "d".repeat(64),
    );
    expect(message(result)).toContain("mount_drift");
  });

  it("refuses a file missing on disk", async () => {
    const { result } = await run(ledgerOf(mounted(true)), good(), sha, false);
    expect(message(result)).toContain("mount_drift");
  });
});

const OPERATION = "submit_invention_build";
const source = { kind: "file" as const, path: "boot/kernel.img", sha256: sha };
const pinDigest = "b".repeat(64);
const other64 = "e".repeat(64);
type Ports = Record<string, unknown>;

/** The other workspace as one existing leaf, pinned with `pinDigest`. */
const pinnedLedger = (): InventionLedger =>
  ledgerOf({
    ...mounted(false),
    decision: { ...decision, existing: { source } },
    build: {
      build_id: 1,
      passed: true,
      attempts: 1,
      files: [],
      test_files: [],
      loc: 0,
      test_command: ["ia-pin", "file", source.path, sha],
      exit_code: 0,
      duration_ms: 1,
      upstream_build_ids: [],
      pin: { digest: pinDigest, detail: "pinned" },
    },
  });
const pinnedMount = () => subtreeDigest(pinnedLedger(), "1") as string;
const measuring = (sha256: string) =>
  vi.fn(async (_ws: string, paths: readonly string[]) =>
    ok(paths.map((path) => ({ path, sha256, loc: 5 }))),
  );
const probeWith = (ports: Ports): InventionBuildProbe =>
  ({
    measure: measuring(sha),
    runTest: vi.fn(),
    ...ports,
  }) as unknown as InventionBuildProbe;
const pinning = (digest: string) =>
  vi.fn(async () => ok({ digest, detail: "pinned" }));

describe("checkMount with the linked-ledger port", () => {
  it("reads the other ledger through the probe's reader, not the given one", async () => {
    const linked = vi.fn(async () => ok(ledgerOf(mounted(true))));
    const given = vi.fn(async () => ok(null));
    const probe = probeWith({ readLinkedLedger: linked });
    const result = await checkMount(given, probe, mine(good()), "1");
    expect(result).toEqual({
      ok: true,
      value: { workspace: OTHER, node_id: "1" },
    });
    expect(linked).toHaveBeenCalledWith(OTHER, OPERATION);
    expect(given).not.toHaveBeenCalled();
  });

  it("refuses mount_drift when the linked reader finds no ledger", async () => {
    const given = vi.fn(async () => ok(ledgerOf(mounted(true))));
    const probe = probeWith({ readLinkedLedger: vi.fn(async () => ok(null)) });
    const result = await checkMount(given, probe, mine(good()), "1");
    expect(message(result)).toContain("mount_drift");
    expect(given).not.toHaveBeenCalled();
  });

  it("passes a failed read or measurement through, not as mount_drift", async () => {
    const failure = err(new AnalysisInputError("read"));
    const fails = vi.fn(async () => failure);
    const ledger = mine(good());
    const unreadable = probeWith({ readLinkedLedger: fails });
    const unread = await checkMount(undefined, unreadable, ledger, "1");
    expect(unread).toEqual(failure);
    const read = vi.fn(async () => ok(ledgerOf(mounted(true))));
    const unmeasured = probeWith({ measure: fails });
    const unmeasurable = await checkMount(read, unmeasured, ledger, "1");
    expect(unmeasurable).toEqual(failure);
    expect(fails).toHaveBeenCalledTimes(2);
  });
});

describe("checkMount pins of the mounted subtree", () => {
  const check = (probe: InventionBuildProbe) =>
    checkMount(
      vi.fn(async () => ok(pinnedLedger())),
      probe,
      mine(pinnedMount()),
      "1",
    );
  const lost: [string, unknown][] = [
    ["another digest", ok({ digest: other64, detail: "pinned" })],
    ["no digest", ok({ detail: "boot/kernel.img not found" })],
    ["no pin", ok(null)],
    ["a failed lookup", err(new AnalysisInputError("pin"))],
  ];

  it("accepts a subtree whose existing leaf still pins the same", async () => {
    const pinOf = pinning(pinDigest);
    const result = await check(probeWith({ pinOf }));
    expect(result).toEqual({
      ok: true,
      value: { workspace: OTHER, node_id: "1" },
    });
    expect(pinOf).toHaveBeenCalledWith(OTHER, source, OPERATION);
  });

  it.each(lost)("refuses mount_drift for %s", async (_name, found) => {
    const pinOf = vi.fn(async () => found);
    const text = message(await check(probeWith({ pinOf })));
    expect(text).toContain("mount_drift");
    expect(text).toContain(`node 1 in ${OTHER}`);
    expect(text).toContain("no longer pinned as recorded");
  });

  it("skips the pins when the probe has no pinOf", async () => {
    expect((await check(probeWith({}))).ok).toBe(true);
  });

  /** The other workspace as a split over a built leaf (1.1) and the pinned leaf (1.2). */
  const deep = (): InventionLedger => ({
    ...pinnedLedger(),
    nodes: {
      "1": {
        ...mounted(false),
        decision: { kind: "split", glue: "g", integration: "none" },
      },
      "1.1": { ...mounted(true), node_id: "1.1" },
      "1.2": { ...pinnedLedger().nodes["1"]!, node_id: "1.2" },
    },
  });
  const mineAt = (mountedId: string): InventionLedger =>
    ledgerOf({
      ...mounted(false),
      decision: {
        ...decision,
        mounts: {
          workspace: OTHER,
          node_id: mountedId,
          digest: subtreeDigest(deep(), mountedId) as string,
        },
      },
    });
  const checkDeep = (mountedId: string, pinOf: unknown) =>
    checkMount(
      vi.fn(async () => ok(deep())),
      probeWith({ pinOf }),
      mineAt(mountedId),
      "1",
    );

  it("names the pinned leaf below the mounted node", async () => {
    const pinOf = pinning(other64);
    const text = message(await checkDeep("1", pinOf));
    expect(text).toContain("mount_drift");
    expect(text).toContain(`node 1.2 in ${OTHER}`);
    expect(pinOf).toHaveBeenCalledTimes(1);
    expect(pinOf).toHaveBeenCalledWith(OTHER, source, OPERATION);
  });

  it("asks for no pin outside the mounted subtree", async () => {
    const pinOf = pinning(other64);
    expect(await checkDeep("1.1", pinOf)).toEqual({
      ok: true,
      value: { workspace: OTHER, node_id: "1.1" },
    });
    expect(pinOf).not.toHaveBeenCalled();
  });
});

describe("mountDrifted", () => {
  const mounting = (digest: string, built = true): InventionNode => ({
    ...mounted(built),
    decision: {
      ...decision,
      mounts: { workspace: OTHER, node_id: "1", digest },
    },
  });
  const watch = async (node: InventionNode, found: unknown, ports?: Ports) => {
    const readLinkedLedger = vi.fn(async () => found);
    const probe = probeWith({ readLinkedLedger, ...ports });
    return { drifted: await mountDrifted(probe, node), readLinkedLedger };
  };
  const same = () => ok(ledgerOf(mounted(true)));
  const failing = vi.fn(async () => err(new AnalysisInputError("measure")));
  const changed: [string, InventionNode, unknown, Ports][] = [
    ["the other ledger is missing", mounting(good()), ok(null), {}],
    [
      "the other ledger is unreadable",
      mounting(good()),
      err(new AnalysisInputError("read")),
      {},
    ],
    [
      "the mounted subtree is not complete",
      mounting(good()),
      ok(ledgerOf(mounted(false))),
      {},
    ],
    ["the subtree digest moved", mounting(other64), same(), {}],
    [
      "a recorded file measures differently",
      mounting(good()),
      same(),
      { measure: measuring(other64) },
    ],
    [
      "the files cannot be measured",
      mounting(good()),
      same(),
      { measure: failing },
    ],
    [
      "a pin of the subtree changed",
      mounting(pinnedMount()),
      ok(pinnedLedger()),
      { pinOf: pinning(other64) },
    ],
  ];

  it("is false while the mounted subtree is as recorded", async () => {
    const { drifted, readLinkedLedger } = await watch(mounting(good()), same());
    expect(drifted).toBe(false);
    expect(readLinkedLedger).toHaveBeenCalledWith(OTHER, OPERATION);
    const pinned = await watch(mounting(pinnedMount()), ok(pinnedLedger()), {
      pinOf: pinning(pinDigest),
    });
    expect(pinned.drifted).toBe(false);
  });

  it.each(changed)("is true when %s", async (_name, node, found, ports) => {
    expect((await watch(node, found, ports)).drifted).toBe(true);
  });

  it("is false without a passing build or a mount, and reads nothing", async () => {
    const built = mounting(good());
    const failed = { ...built, build: { ...built.build!, passed: false } };
    for (const node of [mounting(good(), false), failed, mounted(true)]) {
      const { drifted, readLinkedLedger } = await watch(node, ok(null));
      expect(drifted).toBe(false);
      expect(readLinkedLedger).not.toHaveBeenCalled();
    }
  });

  it("is false when the probe has no linked reader", async () => {
    expect(await mountDrifted(probeWith({}), mounting(other64))).toBe(false);
  });
});
