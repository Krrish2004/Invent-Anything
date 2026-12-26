import { describe, expect, it } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type {
  InventionBuildFile,
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { err, ok } from "../../domain/result.js";
import {
  changedBuildNodes,
  type InventionBuildProbe,
} from "./InventionBuildChanges.js";

const file = (path: string, sha256: string): InventionBuildFile => ({
  path,
  sha256,
  loc: 1,
});
const digest = (character: string) => character.repeat(64);

const node = (
  id: string,
  passed: boolean,
  files: InventionBuildFile[],
): InventionNode => ({
  node_id: id,
  title: `Node ${id}`,
  goal: "goal",
  knowledge: null,
  decision: null,
  build: {
    build_id: 1,
    passed,
    attempts: 1,
    files: files.slice(0, 1),
    test_files: files.slice(1),
    loc: 2,
    test_command: ["true"],
    exit_code: passed ? 0 : 1,
    duration_ms: 1,
    upstream_build_ids: [],
  },
});

const ledgerOf = (nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "test",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});

const probeOver = (disk: Record<string, string>) => {
  const calls: { paths: readonly string[]; operation: string }[] = [];
  const probe: InventionBuildProbe = {
    measure: async (_workspace, paths, operation) => {
      calls.push({ paths, operation });
      if (paths.some((path) => path.startsWith("broken"))) {
        return err(new AnalysisInputError(operation));
      }
      return ok(
        paths.flatMap((path) =>
          Object.hasOwn(disk, path) ? [file(path, disk[path] ?? "")] : [],
        ),
      );
    },
    runTest: async () => err(new AnalysisInputError("unused")),
  };
  return { probe, calls };
};

const built = (id: string, path: string, sha: string) =>
  node(id, true, [file(path, sha), file(`${path}.test`, sha)]);

describe("changedBuildNodes", () => {
  const disk = {
    "a.ts": digest("a"),
    "a.ts.test": digest("a"),
    "b.ts": digest("b"),
  };

  it("leaves a node with unchanged digests out and measures files with test_files", async () => {
    const { probe, calls } = probeOver(disk);
    const ledger = ledgerOf([built("1.1", "a.ts", digest("a"))]);
    expect(await changedBuildNodes(probe, "/w", ledger, ["1.1"])).toEqual([]);
    expect(calls).toEqual([
      { paths: ["a.ts", "a.ts.test"], operation: "submit_invention_build" },
    ]);
  });

  it("measures a path once when it is both a planned file and a test file", async () => {
    // The real measure reads each path once, as here.
    const { probe, calls } = probeOver(disk);
    const once: InventionBuildProbe = {
      ...probe,
      measure: (workspace, paths, operation) =>
        probe.measure(workspace, [...new Set(paths)], operation),
    };
    const both = node("1.1", true, [
      file("a.ts", digest("a")),
      file("a.ts.test", digest("a")),
    ]);
    const ledger = ledgerOf([
      {
        ...both,
        build: {
          ...both.build!,
          files: [file("a.ts", digest("a")), file("a.ts.test", digest("a"))],
          test_files: [file("a.ts.test", digest("a"))],
        },
      },
    ]);
    expect(await changedBuildNodes(once, "/w", ledger, ["1.1"])).toEqual([]);
    expect(calls[0]?.paths).toEqual(["a.ts", "a.ts.test"]);
  });

  it("reports a node whose digest changed", async () => {
    const { probe } = probeOver(disk);
    const ledger = ledgerOf([built("1.1", "a.ts", digest("f"))]);
    expect(await changedBuildNodes(probe, "/w", ledger, ["1.1"])).toEqual([
      "1.1",
    ]);
  });

  it("skips an integration-none split even when its old build's files changed", async () => {
    const { probe, calls } = probeOver(disk);
    const stale = built("1.1", "a.ts", digest("f"));
    const split: InventionNode = {
      ...stale,
      decision: { kind: "split", glue: "g", integration: "none" },
    };
    expect(
      await changedBuildNodes(probe, "/w", ledgerOf([split]), ["1.1"]),
    ).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("reports a node whose files are missing from the measurement", async () => {
    const { probe } = probeOver({ "a.ts": digest("a") });
    const ledger = ledgerOf([built("1.1", "a.ts", digest("a"))]);
    expect(await changedBuildNodes(probe, "/w", ledger, ["1.1"])).toEqual([
      "1.1",
    ]);
  });

  it("reports a node whose measurement fails", async () => {
    const { probe } = probeOver(disk);
    const ledger = ledgerOf([built("1.1", "broken.ts", digest("a"))]);
    expect(await changedBuildNodes(probe, "/w", ledger, ["1.1"])).toEqual([
      "1.1",
    ]);
  });

  it("skips failing builds, unbuilt nodes and absent ids without measuring", async () => {
    const { probe, calls } = probeOver({});
    const unbuilt = { ...node("1.2", true, []), build: null };
    const ledger = ledgerOf([
      node("1.1", false, [file("a.ts", digest("a"))]),
      unbuilt,
    ]);
    const ids = ["1.1", "1.2", "1.2.2", "toString"];
    expect(await changedBuildNodes(probe, "/w", ledger, ids)).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("keeps input order", async () => {
    const { probe } = probeOver(disk);
    const ledger = ledgerOf([
      built("1.1", "a.ts", digest("f")),
      built("1.2", "a.ts", digest("e")),
      built("1.1.1", "a.ts", digest("a")),
    ]);
    expect(
      await changedBuildNodes(probe, "/w", ledger, ["1.2", "1.1.1", "1.1"]),
    ).toEqual(["1.2", "1.1"]);
  });
});

describe("InventionBuildProbe", () => {
  it("accepts a probe with all seven methods and one with only the two required", () => {
    const unused = async () => err(new AnalysisInputError("unused"));
    const full: InventionBuildProbe = {
      measure: unused,
      runTest: unused,
      imports: unused,
      redCheck: unused,
      measureEdits: unused,
      baseCommit: unused,
      scanSources: unused,
    };
    const minimal: InventionBuildProbe = { measure: unused, runTest: unused };
    expect(Object.keys(full)).toHaveLength(7);
    expect(Object.keys(minimal)).toHaveLength(2);
  });
});
