import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { configureInventionInputSchema } from "../../domain/invention/inventionMaintenanceRequests.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { configureInWorkspace } from "./InventionConfigureWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
  type InventionWorkspaceConfig,
} from "./InventionServiceSupport.js";

const WS = "/work/space";
const request = (extra: object = {}) => ({
  workspace: WS,
  detect: false,
  apply: false,
  ...extra,
});

const setup = () => {
  const writeConfig = vi.fn(async () => ok(null));
  const store: InventionLedgerStore = {
    read: async () => ok(startInvention("demo", "goal")),
    write: async () => ok(null),
    writeConfig,
  };
  const probe = {
    measure: vi.fn(),
    runTest: vi.fn(),
  } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, writeConfig };
};

describe("configureInWorkspace panel, reviewer and limits", () => {
  it("previews and saves the validated panel, reviewer and test limits", async () => {
    const { context, writeConfig } = setup();
    const input = configureInventionInputSchema.parse({
      workspace: WS,
      planner: { preset: "claude", panel: { depth: 0 } },
      reviewer: { command: ["review"], lenses: [] },
      test_limits: { retries: 0 },
    });
    const config = {
      planner: input.planner,
      reviewer: input.reviewer,
      test_limits: input.test_limits,
    };
    expect(await configureInWorkspace(context, input)).toMatchObject({
      ok: true,
      value: { config },
    });
    expect(writeConfig).not.toHaveBeenCalled();
    await configureInWorkspace(context, { ...input, apply: true });
    expect(writeConfig).toHaveBeenCalledWith(WS, config, "configure_invention");
  });

  it("preserves distinct fields across concurrent apply calls", async () => {
    const { context } = setup();
    let config: InventionWorkspaceConfig = {
      test_runner: { command: ["make", "test"] },
    };
    const applying: InventionServiceContext = {
      ...context,
      store: {
        ...context.store,
        readConfig: async () => ok(config),
        writeConfig: async (_workspace, next) => {
          config = next;
          return ok(null);
        },
      },
    };
    const reviewer = configureInventionInputSchema.parse({
      workspace: WS,
      apply: true,
      reviewer: { preset: "claude" },
    });
    const limits = configureInventionInputSchema.parse({
      workspace: WS,
      apply: true,
      test_limits: { boot_repeat: 3 },
    });
    const results = await Promise.all([
      configureInWorkspace(applying, reviewer),
      configureInWorkspace(applying, limits),
    ]);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(config).toEqual({
      reviewer: reviewer.reviewer,
      test_limits: limits.test_limits,
      test_runner: { command: ["make", "test"] },
    });
  });
});

describe("configureInWorkspace config fields", () => {
  it("echoes small_model and small_loc", async () => {
    const { context } = setup();
    const builder = {
      preset: "claude" as const,
      small_model: "haiku",
      small_loc: 30,
      concurrency: 1,
      timeout_ms: 5000,
      attempts: 2,
    };
    const preview = await configureInWorkspace(context, request({ builder }));
    expect(preview).toMatchObject({ ok: true, value: { config: { builder } } });
  });

  it("echoes max_run_usd on both and the planner's small model and depth", async () => {
    const { context } = setup();
    const builder = {
      preset: "claude" as const,
      max_run_usd: 2,
      concurrency: 1,
      timeout_ms: 5000,
      attempts: 2,
    };
    const planner = {
      preset: "claude" as const,
      small_model: "haiku",
      small_depth: 4,
      max_run_usd: 0.5,
      concurrency: 1,
      timeout_ms: 5000,
      attempts: 2,
    };
    const preview = await configureInWorkspace(
      context,
      request({ builder, planner }),
    );
    expect(preview).toMatchObject({
      ok: true,
      value: { config: { builder, planner } },
    });
  });

  it("previews and writes builder, registries and batch given with a runner", async () => {
    const { context, writeConfig } = setup();
    const builder = {
      command: ["claude", "-p"],
      concurrency: 2,
      timeout_ms: 5000,
      attempts: 3,
    };
    const test_runner = {
      command: ["npx", "vitest", "run"],
      batch: {
        args: ["--outputFile={report}"],
        format: "vitest-json" as const,
      },
    };
    const given = { test_runner, builder, registries: ["npm" as const] };
    const preview = await configureInWorkspace(context, request(given));
    expect(preview).toMatchObject({ ok: true, value: { config: given } });
    expect(writeConfig).not.toHaveBeenCalled();
    await configureInWorkspace(context, request({ ...given, apply: true }));
    expect(writeConfig).toHaveBeenCalledWith(WS, given, "configure_invention");
  });

  it("echoes the planner's concurrency", async () => {
    const { context } = setup();
    const planner = {
      preset: "claude" as const,
      timeout_ms: 5000,
      attempts: 2,
      concurrency: 3,
    };
    const result = await configureInWorkspace(context, request({ planner }));
    expect(result).toMatchObject({ ok: true, value: { config: { planner } } });
  });

  it("accepts builder or registries alone without detect", async () => {
    const { context } = setup();
    const result = await configureInWorkspace(
      context,
      request({ registries: ["github"] }),
    );
    expect(result).toMatchObject({
      ok: true,
      value: { config: { registries: ["github"] } },
    });
  });

  it("merges the given fields into the existing config on apply and preview", async () => {
    const { context, writeConfig } = setup();
    const existing = {
      test_runner: { command: ["make", "test"] },
      registries: ["npm" as const],
    };
    const merging: InventionServiceContext = {
      ...context,
      store: { ...context.store, readConfig: async () => ok(existing) },
    };
    const builder = {
      command: ["b"],
      concurrency: 1,
      timeout_ms: 1000,
      attempts: 1,
    };
    const preview = await configureInWorkspace(merging, request({ builder }));
    expect(preview).toMatchObject({
      ok: true,
      value: { config: { ...existing, builder } },
    });
    await configureInWorkspace(merging, request({ builder, apply: true }));
    expect(writeConfig).toHaveBeenCalledWith(
      WS,
      { ...existing, builder },
      "configure_invention",
    );
    await configureInWorkspace(
      merging,
      request({ registries: ["pypi"], apply: true }),
    );
    expect(writeConfig).toHaveBeenLastCalledWith(
      WS,
      { ...existing, registries: ["pypi"] },
      "configure_invention",
    );
  });

  it("passes a config read failure through", async () => {
    const { context } = setup();
    const failure = new AnalysisInputError("op", { userMessage: "bad json" });
    const failing: InventionServiceContext = {
      ...context,
      store: { ...context.store, readConfig: async () => err(failure) },
    };
    const result = await configureInWorkspace(
      failing,
      request({ registries: ["npm"], apply: true }),
    );
    expect(result).toEqual({ ok: false, error: failure });
  });
});
