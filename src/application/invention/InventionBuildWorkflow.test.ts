import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type {
  InventionBuildFile,
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import type { SubmitInventionBuildInput } from "../../domain/invention/inventionRequests.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { err, ok } from "../../domain/result.js";
import {
  verifyInventionBuild,
  type InventionBuildProbe,
} from "./InventionBuildWorkflow.js";

const digest = (character: string) => character.repeat(64);
const file = (
  path: string,
  loc = 5,
  sha = digest("a"),
): InventionBuildFile => ({
  path,
  sha256: sha,
  loc,
});
const knowledge = {
  what_it_is: "x",
  what_it_does: "y",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const leaf = (id: string, path: string): InventionNode => ({
  node_id: id,
  title: id,
  goal: "g",
  knowledge,
  decision: {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
  },
  build: {
    build_id: 1,
    passed: true,
    attempts: 1,
    files: [file(path)],
    test_files: [],
    loc: 5,
    test_command: ["true"],
    exit_code: 0,
    duration_ms: 1,
    upstream_build_ids: [],
  },
});
const root: InventionNode = {
  node_id: "1",
  title: "root",
  goal: "g",
  knowledge,
  decision: { kind: "split", glue: "glue" },
  build: null,
};
const ledgerOf = (nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "test",
  revision: 3,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});
const ledger = ledgerOf([root, leaf("1.1", "a.ts"), leaf("1.2", "b.ts")]);

const request: SubmitInventionBuildInput = {
  workspace: "/work",
  node_id: "1",
  files: ["glue.ts"],
  test_files: ["glue.test.ts"],
  edited_files: [],
  require_red: false,
  test_command: ["npm", "test"],
  timeout_ms: 5000,
};
const passingRun: InventionTestRun = {
  exit_code: 0,
  duration_ms: 12,
  timed_out: false,
  output_tail: "ok",
};

const probeWith = (
  run: InventionTestRun = passingRun,
  sizes: Record<string, number> = {},
) => {
  const measure = vi.fn(
    async (
      _w: string,
      paths: readonly string[],
    ): ReturnType<InventionBuildProbe["measure"]> =>
      ok(paths.map((path) => file(path, sizes[path] ?? 5))),
  );
  const runTest = vi.fn(async () => ok(run));
  return { measure, runTest } satisfies InventionBuildProbe;
};

describe("verifyInventionBuild", () => {
  it("passes a clean build and reports the run", async () => {
    const probe = probeWith();
    const signal = new AbortController().signal;
    const result = await verifyInventionBuild(probe, ledger, request, signal);
    expect(result.ok && result.value.outcome.passed).toBe(true);
    expect(result.ok && result.value.report).toEqual({
      ...passingRun,
      passed: true,
      loc: 5,
    });
    expect(probe.measure).toHaveBeenCalledWith(
      "/work",
      ["glue.ts"],
      "submit_invention_build",
    );
    expect(probe.measure).toHaveBeenCalledWith(
      "/work",
      ["glue.test.ts"],
      "submit_invention_build",
    );
    expect(probe.runTest).toHaveBeenCalledWith(
      "/work",
      ["npm", "test"],
      5000,
      signal,
    );
  });

  it.each([
    ["a non-zero exit", { ...passingRun, exit_code: 3 }],
    ["a timeout", { ...passingRun, exit_code: null, timed_out: true }],
  ])("fails the build on %s", async (_name, run) => {
    const result = await verifyInventionBuild(probeWith(run), ledger, request);
    expect(result.ok && result.value.outcome.passed).toBe(false);
    expect(result.ok && result.value.report.passed).toBe(false);
  });

  it("refuses an unadmitted node before measuring or testing", async () => {
    const probe = probeWith();
    const result = await verifyInventionBuild(probe, ledger, {
      ...request,
      node_id: "1.9",
    });
    expect(!result.ok && "rule" in result.error && result.error.rule).toBe(
      "unknown_node",
    );
    expect(probe.measure).not.toHaveBeenCalled();
    expect(probe.runTest).not.toHaveBeenCalled();
  });

  it("accepts a spill between 121 and 240 lines", async () => {
    const probe = probeWith(passingRun, { "glue.ts": 121 });
    const result = await verifyInventionBuild(probe, ledger, request);
    expect(!result.ok && "rule" in result.error && result.error.rule).not.toBe(
      "loc_limit",
    );
  });

  it("refuses a file over the spill limit", async () => {
    const probe = probeWith(passingRun, { "glue.ts": 241 });
    const result = await verifyInventionBuild(probe, ledger, request);
    expect(!result.ok && "rule" in result.error && result.error.rule).toBe(
      "loc_limit",
    );
    expect(probe.runTest).not.toHaveBeenCalled();
  });

  it("refuses when an upstream file changed and names the node", async () => {
    const probe = probeWith();
    probe.measure.mockImplementation(async (_w, paths) =>
      ok(
        paths.map((path) =>
          file(path, 5, path === "a.ts" ? digest("f") : digest("a")),
        ),
      ),
    );
    const result = await verifyInventionBuild(probe, ledger, request);
    expect(!result.ok && "rule" in result.error && result.error).toMatchObject({
      rule: "upstream_changed",
      node_id: "1",
      message: expect.stringMatching(/1\.1.*rebuild/u),
    });
    expect(probe.runTest).not.toHaveBeenCalled();
  });

  it("returns a measure failure unchanged", async () => {
    const failure = new AnalysisInputError("submit_invention_build");
    const probe = probeWith();
    probe.measure.mockResolvedValueOnce(err(failure));
    const result = await verifyInventionBuild(probe, ledger, request);
    expect(!result.ok && result.error).toBe(failure);
    expect(probe.runTest).not.toHaveBeenCalled();
  });

  it("returns a test run failure unchanged", async () => {
    const failure = new AnalysisInputError("submit_invention_build");
    const probe = probeWith();
    probe.runTest.mockResolvedValueOnce(err(failure) as never);
    const result = await verifyInventionBuild(probe, ledger, request);
    expect(!result.ok && result.error).toBe(failure);
  });
});

describe("mutation and interface digest", () => {
  const withMutation = {
    ...request,
    require_mutation: { min_score: 0.6, max_mutants: 8 },
  };
  const instrumented = (run: InventionTestRun = passingRun, killed = 4) => {
    const order: string[] = [];
    const base = probeWith(run);
    const runTest = vi.fn(async () => {
      order.push("test");
      return ok(run);
    });
    const redCheck: NonNullable<InventionBuildProbe["redCheck"]> = async () => {
      order.push("red");
      return ok({ ...passingRun, exit_code: 1 });
    };
    const mutationCheck: NonNullable<
      InventionBuildProbe["mutationCheck"]
    > = async () => {
      order.push("mutation");
      return ok({
        mutants: 4,
        killed,
        survivors: [{ file: "glue.ts", line: 2, operator: "flip" }],
      });
    };
    const interfaceDigest: NonNullable<
      InventionBuildProbe["interfaceDigest"]
    > = async () => {
      order.push("digest");
      return ok(digest("d"));
    };
    const probe = {
      ...base,
      runTest,
      redCheck,
      mutationCheck,
      interfaceDigest,
    };
    return { order, probe };
  };

  it("runs red, mutation, tests, digest in order and records the results", async () => {
    const { order, probe } = instrumented();
    const result = await verifyInventionBuild(probe, ledger, {
      ...withMutation,
      require_red: true,
    });
    expect(order).toEqual(["red", "mutation", "test", "digest"]);
    expect(result.ok && result.value.outcome).toMatchObject({
      mutation: { mutants: 4, killed: 4 },
      interface_digest: digest("d"),
    });
    expect(result.ok && result.value.report.mutation).toEqual({
      mutants: 4,
      killed: 4,
    });
  });

  it("refuses weak tests before running them", async () => {
    const { order, probe } = instrumented(passingRun, 1);
    const result = await verifyInventionBuild(probe, ledger, withMutation);
    expect(!result.ok && "rule" in result.error && result.error.rule).toBe(
      "tests_weak",
    );
    expect(order).toEqual(["mutation"]);
  });

  it("skips the digest when the tests fail", async () => {
    const { order, probe } = instrumented({ ...passingRun, exit_code: 1 });
    const result = await verifyInventionBuild(probe, ledger, request);
    expect(order).toEqual(["test"]);
    expect(result.ok && result.value.outcome.interface_digest).toBeUndefined();
  });

  it("flags a spilled build in the report", async () => {
    const result = await verifyInventionBuild(
      probeWith(passingRun, { "glue.ts": 121 }),
      ledger,
      request,
    );
    expect(result.ok && result.value.report.spilled).toBe(true);
  });
});

describe("verifyInventionBuild isolation", () => {
  const isolated = {
    ...request,
    isolate: true,
    require_red: true,
    require_mutation: { min_score: 0.6, max_mutants: 8 },
  };
  const spied = (redExit = 1) => {
    const roots: Record<string, string> = {};
    const dispose = vi.fn(async () => {});
    const sandbox = vi.fn(async () => ok({ root: "/sandbox", dispose }));
    const redCheck = vi.fn(async (workspace: string) => {
      roots.red = workspace;
      return ok({ ...passingRun, exit_code: redExit });
    });
    const mutationCheck = vi.fn(async (workspace: string) => {
      roots.mutation = workspace;
      return ok({ mutants: 4, killed: 4, survivors: [] });
    });
    const probe = { ...probeWith(), sandbox, redCheck, mutationCheck };
    return { probe, roots, dispose, sandbox };
  };

  it("runs red and mutation in the sandbox, tests in the workspace, and disposes", async () => {
    const { probe, roots, dispose, sandbox } = spied();
    const result = await verifyInventionBuild(probe, ledger, isolated);
    expect(result.ok).toBe(true);
    expect(sandbox).toHaveBeenCalledWith("/work", "submit_invention_build");
    expect(roots).toEqual({ red: "/sandbox", mutation: "/sandbox" });
    expect(probe.runTest).toHaveBeenCalledWith(
      "/work",
      ["npm", "test"],
      5000,
      undefined,
    );
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("disposes after a tests_not_red refusal", async () => {
    const { probe, dispose } = spied(0);
    const result = await verifyInventionBuild(probe, ledger, isolated);
    expect(!result.ok && "rule" in result.error && result.error.rule).toBe(
      "tests_not_red",
    );
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("disposes after a red timeout without running mutants or the real build", async () => {
    const { probe, dispose } = spied();
    probe.redCheck.mockResolvedValueOnce(
      ok({ ...passingRun, exit_code: 1, timed_out: true }),
    );
    const result = await verifyInventionBuild(probe, ledger, isolated);
    expect(!result.ok && result.error).toMatchObject({
      issues: [{ path: ["require_red"] }],
    });
    expect(probe.mutationCheck).not.toHaveBeenCalled();
    expect(probe.runTest).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("disposes when a check throws", async () => {
    const { probe, dispose } = spied();
    probe.redCheck.mockRejectedValueOnce(new Error("boom"));
    await expect(verifyInventionBuild(probe, ledger, isolated)).rejects.toThrow(
      "boom",
    );
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("refuses isolate without a sandbox port", async () => {
    const result = await verifyInventionBuild(probeWith(), ledger, isolated);
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisInputError);
    expect(!result.ok && result.error).toMatchObject({
      issues: [{ path: ["isolate"] }],
    });
  });

  it("uses the workspace when isolate is absent", async () => {
    const { probe, roots, sandbox } = spied();
    const { isolate: _isolate, ...plain } = isolated;
    await verifyInventionBuild(probe, ledger, plain);
    expect(sandbox).not.toHaveBeenCalled();
    expect(roots).toEqual({ red: "/work", mutation: "/work" });
  });
});
