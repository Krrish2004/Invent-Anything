import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  inventInputSchema,
  type InventInput,
} from "../../domain/invention/inventionInventRequests.js";
import {
  DEFAULT_BUILDER_MODEL,
  DEFAULT_PLANNER_MODEL,
} from "../../domain/invention/inventionModels.js";
import {
  DEVICES_MARKER,
  KERNEL64_MARKER,
  type RunnerFacts,
} from "../../domain/invention/inventionRunnerInference.js";
import { err, ok } from "../../domain/result.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import { startInWorkspace } from "./InventionStartCommit.js";
import { changeInWorkspace } from "./InventionLedgerCommits.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { buildGlue, configureForInvent } from "./InventionInventSetup.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
  type InventionWorkspaceConfig,
} from "./InventionServiceSupport.js";

const WS = "/work/space";
const testRunner = { command: ["vitest", "run"] };
const planner = { command: ["my-planner"], timeout_ms: 1000, attempts: 1 };
const builder = {
  command: ["my-builder"],
  concurrency: 1,
  timeout_ms: 1000,
  attempts: 1,
};

const setup = (
  initial: InventionWorkspaceConfig,
  runnerFacts?: InventionBuildProbe["runnerFacts"],
) => {
  let stored = initial;
  const store = {
    readConfig: async () => ok(stored),
    writeConfig: async (_ws: string, next: InventionWorkspaceConfig) => {
      stored = next;
      return ok(null);
    },
  } as unknown as InventionLedgerStore;
  const probe = {
    runnerFacts:
      runnerFacts ??
      (async () =>
        ok({
          files: ["package.json"],
          packageJson: { devDependencies: { vitest: "1" } },
        })),
  } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, config: () => stored, probe };
};

const request = (over: Record<string, unknown> = {}) =>
  ({ workspace: WS, ...over }) as unknown as InventInput;

it("updates only the main models of compatible saved Claude presets", async () => {
  const preset = {
    preset: "claude" as const,
    model: "old",
    small_model: "haiku",
    max_run_usd: 0.75,
    attempts: 3,
    concurrency: 2,
    timeout_ms: 20_000,
  };
  const savedPlanner = {
    ...preset,
    small_depth: 3,
    panel: { size: 3, depth: 1 },
  };
  const savedBuilder = { ...preset, small_loc: 35 };
  const env = setup({
    test_runner: testRunner,
    planner: savedPlanner,
    builder: savedBuilder,
  });
  const result = await configureForInvent(
    env.context,
    inventInputSchema.parse({
      workspace: WS,
      name: "T",
      goal: "Count words.",
      planner_model: "opus",
      builder_model: "sonnet",
    }),
  );
  expect(result.ok).toBe(true);
  expect(env.config().planner).toEqual({ ...savedPlanner, model: "opus" });
  expect(env.config().builder).toEqual({ ...savedBuilder, model: "sonnet" });
});

const emptyFacts = async () => ok({ files: [] as string[] });

const NODE_PROJECT: RunnerFacts = {
  files: [],
  packageJson: { scripts: { test: "node --test" } },
};

/** A workspace that gains the given facts (a package.json by default) once the scaffold port has run. */
const scaffolding = (after: RunnerFacts = NODE_PROJECT) => {
  const written: string[] = [];
  const scaffoldRunner = async (_ws: string, runner: string) => {
    written.push(runner);
    return ok(null);
  };
  const facts = async () =>
    ok<RunnerFacts>(written.length === 0 ? { files: [] } : after);
  return { written, scaffoldRunner, facts };
};

describe("configureForInvent without a runner", () => {
  it("refuses, naming every --runner choice and configure-invention", async () => {
    const env = setup({}, emptyFacts);
    const result = await configureForInvent(env.context, request());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const message = result.error.userMessage;
    expect(message).toContain("--runner node|python|c|kernel|kernel64");
    expect(message).toContain("configure-invention");
  });

  it("scaffolds the requested runner and detects it again", async () => {
    const scaffold = scaffolding();
    const env = setup({}, scaffold.facts);
    Object.assign(env.probe, { scaffoldRunner: scaffold.scaffoldRunner });
    const result = await configureForInvent(
      env.context,
      request({ runner: "node" }),
    );
    expect(result.ok).toBe(true);
    expect(scaffold.written).toEqual(["node"]);
    expect(env.config().test_runner?.command).toEqual(["npm", "test", "--"]);
  });

  it("scaffolds the kernel runner and detects make test", async () => {
    const scaffold = scaffolding({ files: ["Makefile", "Makefile:boot"] });
    const env = setup({}, scaffold.facts);
    Object.assign(env.probe, { scaffoldRunner: scaffold.scaffoldRunner });
    const result = await configureForInvent(
      env.context,
      request({ runner: "kernel" }),
    );
    expect(result.ok).toBe(true);
    expect(scaffold.written).toEqual(["kernel"]);
    expect(env.config().test_runner?.command).toEqual(["make", "test"]);
    // The defaults written before the scaffold survive the second detection.
    expect(env.config().planner?.model).toBe(DEFAULT_PLANNER_MODEL);
    expect(env.config().builder?.model).toBe(DEFAULT_BUILDER_MODEL);
  });

  it("refuses when the scaffold is not detected afterwards", async () => {
    const env = setup({}, emptyFacts);
    Object.assign(env.probe, {
      scaffoldRunner: async () => ok(null),
    });
    const result = await configureForInvent(
      env.context,
      request({ runner: "python" }),
    );
    expect(result.ok).toBe(false);
  });

  it("does not scaffold when a runner is detected or configured", async () => {
    const scaffold = scaffolding();
    const detected = setup({});
    Object.assign(detected.probe, { scaffoldRunner: scaffold.scaffoldRunner });
    await configureForInvent(detected.context, request({ runner: "node" }));
    const configured = setup({ test_runner: testRunner }, emptyFacts);
    Object.assign(configured.probe, {
      scaffoldRunner: scaffold.scaffoldRunner,
    });
    const result = await configureForInvent(
      configured.context,
      request({ runner: "node" }),
    );
    expect(result.ok).toBe(true);
    expect(scaffold.written).toEqual([]);
  });
});

describe("configureForInvent boot harness paths", () => {
  const kernel64 = {
    files: ["Makefile", "Makefile:boot", KERNEL64_MARKER, DEVICES_MARKER],
  };

  it("refreshes the paths once on detection and on each configured resume", async () => {
    const env = setup({}, async () => ok(kernel64));
    const writeBootHarness = vi.fn(async () => ok(null));
    const scaffoldRunner = vi.fn();
    Object.assign(env.probe, { writeBootHarness, scaffoldRunner });
    for (const over of [{ runner: "kernel64" }, {}, { builder }]) {
      expect(await configureForInvent(env.context, request(over))).toEqual(
        ok(null),
      );
    }
    expect(writeBootHarness).toHaveBeenCalledTimes(3);
    expect(writeBootHarness).toHaveBeenCalledWith(WS, "invent");
    expect(scaffoldRunner).not.toHaveBeenCalled();
  });

  it("lets the kernel64 scaffold write its own harness", async () => {
    const scaffold = scaffolding(kernel64);
    const env = setup({}, scaffold.facts);
    const writeBootHarness = vi.fn(async () => ok(null));
    Object.assign(env.probe, {
      writeBootHarness,
      scaffoldRunner: scaffold.scaffoldRunner,
    });
    const result = await configureForInvent(
      env.context,
      request({ runner: "kernel64" }),
    );
    expect(result).toEqual(ok(null));
    expect(scaffold.written).toEqual(["kernel64"]);
    expect(env.config().test_runner?.command).toEqual(["make", "test"]);
    expect(writeBootHarness).not.toHaveBeenCalled();
  });

  it("requires the devices marker and returns a failed refresh", async () => {
    const failed = err(
      new AnalysisInputError("invent", { userMessage: "read only" }),
    );
    const writeBootHarness = vi.fn(async () => failed);
    const plain = setup({ test_runner: testRunner }, emptyFacts);
    Object.assign(plain.probe, { writeBootHarness });
    expect(await configureForInvent(plain.context, request())).toEqual(
      ok(null),
    );
    expect(writeBootHarness).not.toHaveBeenCalled();
    const env = setup({}, async () => ok(kernel64));
    expect(await configureForInvent(env.context, request())).toEqual(ok(null));
    Object.assign(env.probe, { writeBootHarness });
    expect(await configureForInvent(env.context, request())).toEqual(failed);
  });
});

describe("configureForInvent", () => {
  it("keeps a configured planner and builder", async () => {
    const env = setup({ test_runner: testRunner, planner, builder });
    const result = await configureForInvent(env.context, request());
    expect(result.ok).toBe(true);
    expect(env.config().planner).toEqual(planner);
    expect(env.config().planner).not.toHaveProperty("preset");
    expect(env.config().builder).toEqual(builder);
    expect(env.config().builder).not.toHaveProperty("preset");
  });

  it("writes the claude preset and its default models for a missing planner and builder", async () => {
    const env = setup({ test_runner: testRunner });
    const result = await configureForInvent(env.context, request());
    expect(result.ok).toBe(true);
    expect(env.config().planner?.preset).toBe("claude");
    expect(env.config().planner?.model).toBe(DEFAULT_PLANNER_MODEL);
    expect(env.config().builder?.preset).toBe("claude");
    expect(env.config().builder?.model).toBe(DEFAULT_BUILDER_MODEL);
  });

  it("defaults only the side that is missing", async () => {
    const noBuilder = setup({ test_runner: testRunner, planner });
    await configureForInvent(noBuilder.context, request());
    expect(noBuilder.config().planner).toEqual(planner);
    expect(noBuilder.config().builder?.preset).toBe("claude");
    expect(noBuilder.config().builder?.model).toBe(DEFAULT_BUILDER_MODEL);
    const noPlanner = setup({ test_runner: testRunner, builder });
    await configureForInvent(noPlanner.context, request());
    expect(noPlanner.config().builder).toEqual(builder);
    expect(noPlanner.config().planner?.preset).toBe("claude");
    expect(noPlanner.config().planner?.model).toBe(DEFAULT_PLANNER_MODEL);
  });

  it("leaves a configured claude preset without a model as it is", async () => {
    const presetPlanner = {
      preset: "claude" as const,
      timeout_ms: 1000,
      attempts: 1,
    };
    const presetBuilder = { ...presetPlanner, concurrency: 1 };
    const env = setup({
      test_runner: testRunner,
      planner: presetPlanner,
      builder: presetBuilder,
    });
    const result = await configureForInvent(env.context, request());
    expect(result.ok).toBe(true);
    expect(env.config().planner).toEqual(presetPlanner);
    expect(env.config().planner).not.toHaveProperty("model");
    expect(env.config().builder).toEqual(presetBuilder);
    expect(env.config().builder).not.toHaveProperty("model");
  });

  it("writes a given planner and builder as given, without a default model", async () => {
    const env = setup({ test_runner: testRunner });
    const given = { preset: "claude" as const, timeout_ms: 1000, attempts: 1 };
    const result = await configureForInvent(
      env.context,
      request({ planner: given, builder: { ...given, concurrency: 1 } }),
    );
    expect(result.ok).toBe(true);
    expect(env.config().planner).toEqual({ ...given, concurrency: 1 });
    expect(env.config().builder).toEqual({ ...given, concurrency: 1 });
  });

  it("returns the error of a config read that fails", async () => {
    const env = setup({});
    const failure = new AnalysisInputError("invent", {
      userMessage: "config unreadable",
    });
    const store = {
      ...env.context.store,
      readConfig: async () => err(failure),
    } as unknown as InventionLedgerStore;
    const result = await configureForInvent(
      { ...env.context, store },
      request(),
    );
    expect(result).toEqual(err(failure));
  });
});

describe("buildGlue", () => {
  const glueEnv = async () => {
    const changed = new Set<string>();
    let exit = 0;
    const ledgers = new Map<string, InventionLedger>();
    const store = {
      read: async (ws: string) => ok(ledgers.get(ws) ?? null),
      write: async (ws: string, ledger: InventionLedger) => {
        ledgers.set(ws, ledger);
        return ok(null);
      },
    } as unknown as InventionLedgerStore;
    const probe = {
      measure: async (_ws: string, paths: readonly string[]) =>
        ok(
          paths.map((path) => ({
            path,
            sha256: (changed.has(path) ? "b" : "a").repeat(64),
            loc: 5,
          })),
        ),
      runTest: async () =>
        ok({
          exit_code: exit,
          duration_ms: 1,
          timed_out: false,
          output_tail: "",
        }),
    } as unknown as InventionBuildProbe;
    const context: InventionServiceContext = {
      store,
      probe,
      queue: new WorkspaceQueue(),
    };
    const scope = { operation: "test_operation", workspace: WS };
    const sources = [{ basis: "observed" as const, reference: "r" }];
    await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
    await changeInWorkspace(context, scope, {
      kind: "record_knowledge",
      node_id: "1",
      knowledge: { what_it_is: "x", what_it_does: "y", sources },
    });
    await changeInWorkspace(context, scope, {
      kind: "decide",
      node_id: "1",
      decision: {
        kind: "buildable",
        interface: "i",
        approach: "a",
        test_plan: "t",
        estimated_loc: 5,
        depends_on: [],
      },
    });
    const built = await submitBuildInWorkspace(context, {
      workspace: WS,
      node_id: "1",
      files: ["a.ts"],
      test_files: ["a.test.ts"],
      edited_files: [],
      require_red: false,
      test_command: ["true"],
      timeout_ms: 1000,
    } as never);
    expect(built.ok).toBe(true);
    return {
      context,
      changed,
      failTests: () => {
        exit = 1;
      },
    };
  };

  it("counts nothing for a node that was already complete", async () => {
    const env = await glueEnv();
    expect(await buildGlue(env.context, WS)).toEqual(ok(0));
  });

  it("counts a stale node that the rebuild completes", async () => {
    const env = await glueEnv();
    env.changed.add("a.ts");
    expect(await buildGlue(env.context, WS)).toEqual(ok(1));
  });

  it("counts nothing for a node that stays stale after the rebuild", async () => {
    const env = await glueEnv();
    env.changed.add("a.ts");
    env.failTests();
    expect(await buildGlue(env.context, WS)).toEqual(ok(0));
  });
});
