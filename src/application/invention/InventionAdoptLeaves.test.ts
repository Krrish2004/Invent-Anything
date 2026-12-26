import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { orderUnits } from "../../domain/invention/inventionDependencyGraph.js";
import { dependencyProposal } from "../../domain/invention/inventionDependencyLayout.js";
import { applyProposal } from "../../domain/invention/inventionProposalApply.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import {
  adoptLeaf,
  buildRounds,
  draftDecision,
  leafPlacement,
  missingPorts,
  proposeLayout,
  refuse,
  testsByGroup,
} from "./InventionAdoptLeaves.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { WorkspaceQueue } from "./InventionServiceSupport.js";

const WS = "/work/space";
const failure = new AnalysisInputError("op", { userMessage: "boom" });
const contextWith = (probe: Partial<InventionBuildProbe>) =>
  ({
    store: { read: async () => ok(null), write: async () => ok(null) },
    probe: { measure: vi.fn(), runTest: vi.fn(), ...probe },
    queue: new WorkspaceQueue(),
  }) as unknown as InventionServiceContext;
const measured = (locs: Record<string, number>) =>
  vi.fn(async (_ws: string, paths: readonly string[]) =>
    ok(
      paths.map((path) => ({
        path,
        sha256: "a".repeat(64),
        loc: locs[path] ?? 0,
      })),
    ),
  );
const describeSource = vi.fn(async (_ws: string, paths: readonly string[]) =>
  ok(
    paths.map((path) => ({
      path,
      doc: `Doc of ${path}.`,
      exports: [{ signature: `${path}(): void`, doc: "x" }],
      imports: [],
    })),
  ),
);
const message = (result: { ok: boolean; error?: unknown }) =>
  result.error instanceof AnalysisInputError ? result.error.userMessage : "";

describe("leafPlacement", () => {
  it("uses the files, else the single file, else the title", () => {
    const base = {
      node_id: "1.2",
      title: "T",
      goal: "g",
      kind: "buildable",
    } as const;
    expect(
      leafPlacement({ ...base, files: ["a.ts", "b.ts"], depends_on: ["1.1"] }),
    ).toEqual({
      leaf_id: "1.2",
      path: "a.ts",
      depends_on: ["1.1"],
      files: ["a.ts", "b.ts"],
    });
    expect(leafPlacement({ ...base, file: "c.ts" })).toMatchObject({
      path: "c.ts",
      files: ["c.ts"],
      depends_on: [],
    });
    expect(leafPlacement(base)).toMatchObject({ path: "T", files: [] });
  });
});

describe("missingPorts and refuse", () => {
  it("lists each missing adopt port and names them in the refusal", () => {
    expect(missingPorts(contextWith({}))).toEqual([
      "describeSource",
      "listTests",
      "imports",
    ]);
    expect(
      missingPorts(
        contextWith({ describeSource, listTests: vi.fn(), imports: vi.fn() }),
      ),
    ).toEqual([]);
    expect(message(refuse(["listTests", "imports"]))).toBe(
      "This server cannot adopt files: the probe lacks listTests, imports.",
    );
  });
});

describe("testsByGroup", () => {
  it("discovers colocated and importing tests per group", async () => {
    const context = contextWith({
      listTests: async () => ok(["src/a.test.ts", "tests/b.test.ts"]),
      imports: async () => ok(new Map([["tests/b.test.ts", ["src/b.ts"]]])),
    });
    const found = await testsByGroup(context, WS, [
      ["src/a.ts"],
      ["src/b.ts"],
      ["src/c.ts"],
    ]);
    expect(found).toEqual(ok([["src/a.test.ts"], ["tests/b.test.ts"], []]));
  });

  it("gives a helper without tests its importer's tests", async () => {
    const context = contextWith({
      listTests: async () => ok(["src/facade.test.ts"]),
      imports: async (_ws: string, paths: readonly string[]) =>
        ok(
          paths.includes("src/facade.test.ts")
            ? new Map([["src/facade.test.ts", ["src/facade.ts"]]])
            : new Map([["src/facade.ts", ["src/helper.ts"]]]),
        ),
    });
    const found = await testsByGroup(context, WS, [
      ["src/facade.ts"],
      ["src/helper.ts"],
    ]);
    expect(found).toEqual(ok([["src/facade.test.ts"], ["src/facade.test.ts"]]));
  });

  it("returns empty groups without a listing and passes failures through", async () => {
    expect(await testsByGroup(contextWith({}), WS, [["a.ts"]])).toEqual(
      ok([[]]),
    );
    const listFails = contextWith({ listTests: async () => err(failure) });
    expect(await testsByGroup(listFails, WS, [["a.ts"]])).toEqual(err(failure));
    const importsFail = contextWith({
      listTests: async () => ok(["a.test.ts"]),
      imports: async () => err(failure),
    });
    expect(await testsByGroup(importsFail, WS, [["a.ts"]])).toEqual(
      err(failure),
    );
  });
});

describe("draftDecision", () => {
  const placement = {
    leaf_id: "1.1",
    path: "src/a.ts",
    depends_on: [],
    files: ["src/a.ts", "src/b.ts"],
  };

  it("sums the measured lines and keeps every file of a group", async () => {
    const context = contextWith({
      describeSource,
      measure: measured({ "src/a.ts": 30, "src/b.ts": 20 }),
    });
    const drafted = await draftDecision(context, WS, placement, [
      "src/a.test.ts",
    ]);
    if (!drafted.ok) throw drafted.error;
    expect(drafted.value).toMatchObject({
      kind: "buildable",
      estimated_loc: 50,
      files: ["src/a.ts", "src/b.ts"],
      approach: "Implemented in src/a.ts: Doc of src/a.ts.",
    });
    expect(drafted.value.interface).toContain("src/b.ts(): void");
  });

  it("counts an empty file as one line and keeps a single file implicit", async () => {
    const context = contextWith({ describeSource, measure: measured({}) });
    const drafted = await draftDecision(
      context,
      WS,
      { leaf_id: "1.1", path: "src/a.ts", depends_on: [] },
      [],
    );
    if (!drafted.ok) throw drafted.error;
    expect(drafted.value).toMatchObject({
      estimated_loc: 1,
      files: ["src/a.ts"],
    });
  });

  it("refuses without describeSource and passes failures through", async () => {
    expect(
      message(await draftDecision(contextWith({}), WS, placement, [])),
    ).toContain("describeSource");
    const described = contextWith({ describeSource: async () => err(failure) });
    expect(await draftDecision(described, WS, placement, [])).toEqual(
      err(failure),
    );
    const unmeasured = contextWith({
      describeSource,
      measure: async () => err(failure),
    });
    expect(await draftDecision(unmeasured, WS, placement, [])).toEqual(
      err(failure),
    );
  });
});

describe("proposeLayout", () => {
  const request = { workspace: WS, files: ["src/a.ts", "src/b.ts"] } as never;

  it("orders the files by their imports into a proposal", async () => {
    const context = contextWith({
      measure: measured({ "src/a.ts": 100, "src/b.ts": 100 }),
      imports: async () => ok(new Map([["src/b.ts", ["src/a.ts"]]])),
    });
    const proposed = await proposeLayout(context, request, "Name");
    if (!proposed.ok) throw proposed.error;
    expect(proposed.value.map((n) => [n.node_id, n.kind, n.files])).toEqual([
      ["1", "split", undefined],
      ["1.1", "buildable", ["src/a.ts"]],
      ["1.2", "buildable", ["src/b.ts"]],
    ]);
    expect(proposed.value[2]?.depends_on).toEqual(["1.1"]);
  });

  it("asks for value imports only, while test discovery reads every import", async () => {
    const imports = vi.fn(async () => ok(new Map<string, string[]>()));
    const context = contextWith({
      measure: measured({ "src/a.ts": 10, "src/b.ts": 10 }),
      imports,
      listTests: async () => ok(["src/a.test.ts"]),
    });
    await proposeLayout(context, request, "Name");
    expect(imports).toHaveBeenLastCalledWith(
      WS,
      ["src/a.ts", "src/b.ts"],
      expect.any(String),
      { valueOnly: true },
    );
    imports.mockClear();
    await testsByGroup(context, WS, [["src/a.ts"]]);
    for (const call of imports.mock.calls as unknown[][])
      expect(call[3]).toBeUndefined();
  });

  it("proposes nothing without imports and passes failures through", async () => {
    expect(
      await proposeLayout(contextWith({ measure: measured({}) }), request, "N"),
    ).toEqual(ok([]));
    expect(
      await proposeLayout(
        contextWith({ measure: async () => err(failure) }),
        request,
        "N",
      ),
    ).toEqual(err(failure));
    const importsFail = contextWith({
      measure: measured({}),
      imports: async () => err(failure),
    });
    expect(await proposeLayout(importsFail, request, "N")).toEqual(
      err(failure),
    );
  });
});

describe("adoptLeaf", () => {
  it("names the leaf and the failing step", async () => {
    const reason = await adoptLeaf(contextWith({ describeSource }), {
      workspace: WS,
      placement: { leaf_id: "1.4", path: "src/a.ts", depends_on: [] },
      tests: [],
    });
    expect(reason).toMatch(/^Adopting 1\.4 failed at gather: /u);
  });
});

describe("buildRounds", () => {
  const FILES = 520;
  const proposal = (count: number) =>
    dependencyProposal(
      orderUnits(
        Array.from({ length: count }, (_, i) => ({
          path: `src/f${String(i).padStart(4, "0")}.ts`,
          loc: 100,
        })),
        new Map(),
      ),
      "Whole",
    );
  const contextOf = (count: number, exitCode: number) => {
    const applied = applyProposal(
      startInvention("demo", "Rebuild it"),
      proposal(count),
      "src",
    );
    if (!applied.ok) throw new Error("proposal did not apply");
    let current = applied.value.ledger;
    const runTest = vi.fn(async () =>
      ok({
        exit_code: exitCode,
        duration_ms: 1,
        timed_out: false,
        output_tail: "",
      }),
    );
    const tests = proposal(count).flatMap((n) =>
      (n.files ?? []).map((f) => f.replace(".ts", ".test.ts")),
    );
    const context = {
      store: {
        read: async () => ok(current),
        readConfig: async () => ok({ test_runner: { command: ["t"] } }),
        write: async (_ws: string, next: typeof current) => {
          current = next;
          return ok(null);
        },
      },
      probe: {
        measure: measured({}),
        runTest,
        listTests: async () => ok(tests),
        imports: async () => ok(new Map()),
      },
      queue: new WorkspaceQueue(),
    } as unknown as InventionServiceContext;
    return context;
  };
  const request = {
    workspace: WS,
    require_red: false,
    concurrency: 1000,
  } as never;

  it("rebuilds at most 500 nodes in one reverify call", async () => {
    const result = await buildRounds(contextOf(FILES, 1), request);
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toHaveLength(500);
  }, 120_000);

  it("keeps running rounds while work remains, then stops when none is left", async () => {
    const result = await buildRounds(contextOf(FILES, 0), request);
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toHaveLength(FILES);
    expect(result.value.remaining).toEqual([]);
  }, 120_000);

  it("passes a missing ledger through as a failure", async () => {
    const nothing = await buildRounds(contextWith({}), request);
    expect(nothing.ok).toBe(false);
  });
});
