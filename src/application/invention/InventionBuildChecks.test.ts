import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type {
  InventionBuildFile,
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { err, ok } from "../../domain/result.js";
import type {
  InventionBuildProbe,
  InventionMutationRun,
} from "./InventionBuildChanges.js";
import {
  auditImports,
  digestInterface,
  measureEdits,
  requireMutation,
  requireRed,
  type ResolvedBuildRequest,
} from "./InventionBuildChecks.js";

const knowledge = {
  what_it_is: "x",
  what_it_does: "y",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const file = (path: string, loc = 5): InventionBuildFile => ({
  path,
  sha256: "a".repeat(64),
  loc,
});
const leaf = (node_id: string, built?: string): InventionNode => ({
  node_id,
  title: node_id,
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
  build:
    built === undefined
      ? null
      : {
          build_id: 2,
          passed: true,
          attempts: 1,
          files: [file(built)],
          test_files: [],
          loc: 5,
          test_command: ["t"],
          exit_code: 0,
          duration_ms: 1,
          upstream_build_ids: [],
        },
});
const ledger = (extra: Partial<InventionLedger> = {}): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 3,
  nodes: {
    "1": {
      ...leaf("1"),
      decision: { kind: "split", glue: "g" },
      build: null,
    },
    "1.1": leaf("1.1", "a.ts"),
    "1.2": leaf("1.2"),
  },
  ...extra,
});
const request = (
  overrides: Partial<ResolvedBuildRequest> = {},
): ResolvedBuildRequest => ({
  workspace: "/w",
  node_id: "1.2",
  files: ["b.ts"],
  test_files: [],
  edited_files: [],
  require_red: false,
  test_command: ["node", "t.mjs"],
  timeout_ms: 1000,
  ...overrides,
});
const probe = (overrides: Partial<InventionBuildProbe> = {}) =>
  ({
    measure: vi.fn(async () => ok([])),
    runTest: vi.fn(async () =>
      ok({ exit_code: 0, duration_ms: 1, timed_out: false, output_tail: "" }),
    ),
    ...overrides,
  }) satisfies InventionBuildProbe;
const message = (result: { ok: boolean; error?: unknown }) =>
  result.error instanceof AnalysisInputError ? result.error.userMessage : "";

describe("measureEdits", () => {
  it("returns no files when nothing is edited", async () => {
    expect(await measureEdits(probe(), ledger(), request())).toEqual(ok([]));
  });
  it("refuses edits without a base commit", async () => {
    const result = await measureEdits(
      probe({ measureEdits: vi.fn() }),
      ledger(),
      request({ edited_files: ["old.ts"] }),
    );
    expect(message(result)).toContain("no base commit");
  });
  it("measures edits against the base commit", async () => {
    const measured = vi.fn(async () => ok([file("old.ts", 3)]));
    const result = await measureEdits(
      probe({ measureEdits: measured }),
      ledger({ base_commit: "b".repeat(40) }),
      request({ edited_files: ["old.ts"] }),
    );
    expect(result).toEqual(ok([file("old.ts", 3)]));
    expect(measured).toHaveBeenCalledWith(
      "/w",
      ["old.ts"],
      "b".repeat(40),
      "submit_invention_build",
    );
  });
});

describe("auditImports", () => {
  it("allows a build when the probe cannot scan imports", async () => {
    expect(
      await auditImports(probe(), ledger(), request(), [file("b.ts")]),
    ).toEqual(ok(null));
  });
  it("refuses an import of a sibling's file", async () => {
    const imports = vi.fn(async () => ok(new Map([["b.ts", ["a.ts"]]])));
    const result = await auditImports(probe({ imports }), ledger(), request(), [
      file("b.ts"),
    ]);
    expect(!result.ok && "rule" in result.error && result.error.rule).toBe(
      "undeclared_dependency",
    );
  });
  it("allows imports of unowned files", async () => {
    const imports = vi.fn(async () => ok(new Map([["b.ts", ["lib.ts"]]])));
    expect(
      await auditImports(probe({ imports }), ledger(), request(), [
        file("b.ts"),
      ]),
    ).toEqual(ok(null));
  });
  it("audits value imports only, since a type-only import orders nothing", async () => {
    const imports = vi.fn(async () => ok(new Map([["b.ts", []]])));
    await auditImports(probe({ imports }), ledger(), request(), [file("b.ts")]);
    expect(imports).toHaveBeenCalledWith(
      expect.any(String),
      ["b.ts"],
      expect.any(String),
      { valueOnly: true },
    );
  });
});

describe("requireRed", () => {
  const run = (exit_code: number | null, timed_out = false) =>
    vi.fn(async () =>
      ok({ exit_code, duration_ms: 1, timed_out, output_tail: "" }),
    );
  it("does nothing unless require_red is set", async () => {
    const redCheck = run(0);
    expect(
      await requireRed(probe({ redCheck }), request(), [file("b.ts")]),
    ).toEqual(ok(null));
    expect(redCheck).not.toHaveBeenCalled();
  });
  it("refuses require_red without implementation files", async () => {
    const result = await requireRed(
      probe({ redCheck: run(1) }),
      request({ require_red: true }),
      [],
    );
    expect(message(result)).toContain("needs implementation files");
  });
  it("refuses tests that pass against stubs", async () => {
    const result = await requireRed(
      probe({ redCheck: run(0) }),
      request({ require_red: true }),
      [file("b.ts")],
    );
    expect(!result.ok && "rule" in result.error && result.error.rule).toBe(
      "tests_not_red",
    );
  });
  it("requires a completed nonzero exit against stubs", async () => {
    const check = (redCheck: NonNullable<InventionBuildProbe["redCheck"]>) =>
      requireRed(probe({ redCheck }), request({ require_red: true }), [
        file("b.ts"),
      ]);
    expect(await check(run(7))).toEqual(ok(null));
    for (const code of [null, 0, 1])
      expect(message(await check(run(code, true)))).toContain("timed out");
    expect(message(await check(run(null)))).toContain("no exit code");
    const failure = new AnalysisInputError("test", { userMessage: "ENOENT" });
    const result = await check(async () => err(failure));
    expect(!result.ok && result.error).toBe(failure);
  });
  it("preserves cancellation even when the probe returns a nonzero exit", async () => {
    const controller = new AbortController();
    const cause = new Error("stop checking");
    const redCheck = async () => {
      controller.abort(cause);
      return ok({
        exit_code: 1,
        duration_ms: 1,
        timed_out: false,
        output_tail: "",
      });
    };
    const result = await requireRed(
      probe({ redCheck }),
      request({ require_red: true }),
      [file("b.ts")],
      controller.signal,
    );
    expect(!result.ok && result.error).toMatchObject({
      _tag: "AnalysisCancelledError",
      cause,
    });
  });
  it("never stubs a test file the build lists among its files", async () => {
    // A planner may plan the leaf's test beside its source; an empty test would pass.
    const redCheck = run(1);
    await requireRed(
      probe({ redCheck }),
      request({ require_red: true, test_files: ["b.check.ts"] }),
      [file("src/count.js"), file("src/count.test.js"), file("b.check.ts")],
    );
    expect(redCheck).toHaveBeenCalledWith(
      expect.anything(),
      ["src/count.js"],
      expect.anything(),
      expect.anything(),
      undefined,
    );
    const onlyTests = await requireRed(
      probe({ redCheck: run(1) }),
      request({ require_red: true }),
      [file("src/count.test.js")],
    );
    expect(message(onlyTests)).toContain("needs implementation files");
  });
  it("never stubs the expect file of a kernel boot test", async () => {
    // A planner may list both boot test files; a stubbed expect file would fail any kernel.
    const redCheck = run(1);
    await requireRed(probe({ redCheck }), request({ require_red: true }), [
      file("arch/serial.c"),
      file("tests/boot_serial.c"),
      file("tests/boot_serial.expect"),
    ]);
    expect(redCheck).toHaveBeenCalledWith(
      "/w",
      ["arch/serial.c"],
      ["node", "t.mjs"],
      1000,
      undefined,
    );
    const onlyBootFiles = await requireRed(
      probe({ redCheck: run(1) }),
      request({ require_red: true }),
      [file("tests/boot_serial.expect"), file("tests/boot_kernel.expect")],
    );
    expect(message(onlyBootFiles)).toContain("needs implementation files");
  });
});

type MutationCheck = NonNullable<InventionBuildProbe["mutationCheck"]>;
const mutationRequest = (min_score = 0.6, max_mutants = 8) =>
  request({ require_mutation: { min_score, max_mutants } });
const mutants = (run: InventionMutationRun) => {
  const spy = vi.fn();
  const mutationCheck: MutationCheck = async (...args) => {
    spy(...args);
    return ok(run);
  };
  return { spy, probe: probe({ mutationCheck }) };
};
const survivor = (line: number) => ({ file: "b.ts", line, operator: "flip" });

describe("requireMutation", () => {
  it("skips without require_mutation", async () => {
    expect(await requireMutation(probe(), request(), [file("b.ts")])).toEqual(
      ok(undefined),
    );
  });
  it("refuses a probe without mutationCheck", async () => {
    const result = await requireMutation(probe(), mutationRequest(), [
      file("b.ts"),
    ]);
    expect(message(result)).toContain("mutation");
  });
  it("accepts zero mutants as 0 of 0", async () => {
    const { probe: p } = mutants({ mutants: 0, killed: 0, survivors: [] });
    expect(await requireMutation(p, mutationRequest(), [file("b.ts")])).toEqual(
      ok({ mutants: 0, killed: 0 }),
    );
  });
  it("passes the files and options to the probe", async () => {
    const { spy, probe: p } = mutants({ mutants: 4, killed: 3, survivors: [] });
    const signal = new AbortController().signal;
    const result = await requireMutation(
      p,
      mutationRequest(0.5, 4),
      [file("b.ts")],
      signal,
    );
    expect(result).toEqual(ok({ mutants: 4, killed: 3 }));
    expect(spy).toHaveBeenCalledWith("/w", ["b.ts"], ["node", "t.mjs"], {
      timeoutMs: 1000,
      maxMutants: 4,
      signal,
    });
  });
  it("refuses a weak score listing at most five survivors", async () => {
    const survivors = [1, 2, 3, 4, 5, 6].map(survivor);
    const { probe: p } = mutants({ mutants: 10, killed: 4, survivors });
    const result = await requireMutation(p, mutationRequest(), [file("b.ts")]);
    expect(!result.ok && "rule" in result.error && result.error.rule).toBe(
      "tests_weak",
    );
    const text =
      !result.ok && "message" in result.error ? result.error.message : "";
    expect(text).toContain(
      "Tests caught 4 of 10 mutants (score 0.40, below 0.60).",
    );
    expect(text).toContain("b.ts:5 flip");
    expect(text).not.toContain("b.ts:6 flip");
  });
  it("leaves ignored survivors out of the score and records how many", async () => {
    const survivors = [1, 2, 3].map(survivor);
    const { probe: p } = mutants({ mutants: 5, killed: 2, survivors });
    const ignore = [1, 2].map((line) => ({
      ...survivor(line),
      reason: "equivalent: same observable result",
    }));
    const result = await requireMutation(
      p,
      request({ require_mutation: { min_score: 0.6, max_mutants: 8, ignore } }),
      [file("b.ts")],
    );
    expect(result).toEqual(ok({ mutants: 3, killed: 2, ignored: 2 }));
    const strict = await requireMutation(p, mutationRequest(), [file("b.ts")]);
    expect(strict.ok).toBe(false);
  });

  it("accepts a score exactly at the minimum", async () => {
    const { probe: p } = mutants({ mutants: 5, killed: 3, survivors: [] });
    expect(
      (await requireMutation(p, mutationRequest(), [file("b.ts")])).ok,
    ).toBe(true);
  });
  it("refuses a build with no implementation files", async () => {
    const { probe: p } = mutants({ mutants: 1, killed: 1, survivors: [] });
    expect((await requireMutation(p, mutationRequest(), [])).ok).toBe(false);
  });
  it("never mutates the expect file of a kernel boot test", async () => {
    // A mutated expect line is killed at once, which would inflate the score.
    const { spy, probe: p } = mutants({ mutants: 2, killed: 2, survivors: [] });
    const result = await requireMutation(p, mutationRequest(), [
      file("arch/serial.c"),
      file("tests/boot_serial.c"),
      file("tests/boot_serial.expect"),
    ]);
    expect(result).toEqual(ok({ mutants: 2, killed: 2 }));
    expect(spy).toHaveBeenCalledWith(
      "/w",
      ["arch/serial.c"],
      ["node", "t.mjs"],
      { timeoutMs: 1000, maxMutants: 8 },
    );
    const onlyExpect = await requireMutation(p, mutationRequest(), [
      file("tests/boot_serial.expect"),
    ]);
    expect(message(onlyExpect)).toContain("needs implementation files");
  });
});

describe("digestInterface", () => {
  it("returns undefined when the probe cannot digest", async () => {
    expect(await digestInterface(probe(), "/w", [file("b.ts")])).toEqual(
      ok(undefined),
    );
  });
  it("digests the implementation files", async () => {
    const interfaceDigest = vi.fn(async () => ok("c".repeat(64)));
    const result = await digestInterface(probe({ interfaceDigest }), "/w", [
      file("b.ts"),
    ]);
    expect(result).toEqual(ok("c".repeat(64)));
    expect(interfaceDigest).toHaveBeenCalledWith(
      "/w",
      ["b.ts"],
      "submit_invention_build",
    );
  });
});
