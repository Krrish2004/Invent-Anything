import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { configureInWorkspace } from "./InventionConfigureWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const WS = "/work/space";
const request = (extra: object = {}) => ({
  workspace: WS,
  detect: false,
  apply: false,
  ...extra,
});

const setup = (options: { facts?: boolean; write?: boolean } = {}) => {
  const writeConfig = vi.fn(async () => ok(null));
  const runnerFacts = vi.fn(async () =>
    ok({
      packageJson: { devDependencies: { vitest: "1" } },
      files: [] as string[],
    }),
  );
  const store: InventionLedgerStore = {
    read: async () => ok(startInvention("demo", "goal")),
    write: async () => ok(null),
    ...(options.write === false ? {} : { writeConfig }),
  };
  const probe = {
    measure: vi.fn(),
    runTest: vi.fn(),
    ...(options.facts === false ? {} : { runnerFacts }),
  } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, writeConfig, runnerFacts };
};

const inputError = (
  result: Awaited<ReturnType<typeof configureInWorkspace>>,
) => {
  if (result.ok) throw new Error("expected an input error");
  expect(result.error).toBeInstanceOf(AnalysisInputError);
  return result.error as AnalysisInputError;
};

describe("configureInWorkspace", () => {
  it("works before any invention exists and returns only the config and reasons", async () => {
    const { context, writeConfig } = setup();
    const empty: InventionServiceContext = {
      ...context,
      store: { ...context.store, read: async () => ok(null) },
    };
    const result = await configureInWorkspace(
      empty,
      request({ detect: true, apply: true }),
    );
    if (!result.ok) throw result.error;
    expect(result.value).toEqual({
      config: { test_runner: { command: ["npx", "vitest", "run"] } },
      reasons: expect.arrayContaining([expect.stringContaining("vitest")]),
    });
    expect(writeConfig).toHaveBeenCalledTimes(1);
  });

  it("previews an explicit runner without writing or probing", async () => {
    const { context, writeConfig, runnerFacts } = setup();
    const result = await configureInWorkspace(
      context,
      request({ detect: true, test_runner: { command: ["make", "test"] } }),
    );
    expect(result).toMatchObject({
      ok: true,
      value: {
        config: { test_runner: { command: ["make", "test"] } },
        reasons: ["test runner given explicitly"],
      },
    });
    expect(writeConfig).not.toHaveBeenCalled();
    expect(runnerFacts).not.toHaveBeenCalled();
  });

  it("detects the runner from facts and previews it", async () => {
    const { context, writeConfig } = setup();
    const result = await configureInWorkspace(
      context,
      request({ detect: true }),
    );
    expect(result).toMatchObject({
      ok: true,
      value: {
        config: { test_runner: { command: ["npx", "vitest", "run"] } },
        reasons: ["package.json lists vitest in devDependencies"],
      },
    });
    expect(writeConfig).not.toHaveBeenCalled();
  });

  it("writes the config on apply", async () => {
    const { context, writeConfig } = setup();
    const result = await configureInWorkspace(
      context,
      request({
        apply: true,
        test_runner: { command: ["go", "test"], focused_pattern: "^a" },
      }),
    );
    expect(result.ok).toBe(true);
    expect(writeConfig).toHaveBeenCalledWith(
      WS,
      { test_runner: { command: ["go", "test"], focused_pattern: "^a" } },
      "configure_invention",
    );
  });

  it("keeps an explicit runner's exclusive setting", async () => {
    const { context, writeConfig } = setup();
    const runner = { command: ["npm", "test"], exclusive: "all" as const };
    const result = await configureInWorkspace(
      context,
      request({ apply: true, test_runner: runner }),
    );
    expect(result).toMatchObject({
      ok: true,
      value: { config: { test_runner: runner } },
    });
    expect(writeConfig).toHaveBeenCalledWith(
      WS,
      { test_runner: runner },
      "configure_invention",
    );
  });

  it("returns an empty config with a reason when nothing is detected", async () => {
    const { context } = setup();
    vi.mocked(context.probe.runnerFacts!).mockResolvedValue(ok({ files: [] }));
    const result = await configureInWorkspace(
      context,
      request({ detect: true }),
    );
    expect(result).toMatchObject({
      ok: true,
      value: { config: {}, reasons: ["no known test runner found"] },
    });
  });

  it("refuses neither runner nor detect", async () => {
    const { context } = setup();
    const error = inputError(await configureInWorkspace(context, request()));
    expect(error.userMessage).toContain("detect");
  });

  it("refuses detect without a runnerFacts port", async () => {
    const { context } = setup({ facts: false });
    inputError(await configureInWorkspace(context, request({ detect: true })));
  });

  it("refuses apply without a writeConfig port", async () => {
    const { context } = setup({ write: false });
    inputError(
      await configureInWorkspace(
        context,
        request({ apply: true, test_runner: { command: ["x"] } }),
      ),
    );
  });

  it("passes a runner facts failure through", async () => {
    const { context } = setup();
    const failure = new AnalysisInputError("op", { userMessage: "boom" });
    vi.mocked(context.probe.runnerFacts!).mockResolvedValue(err(failure));
    const result = await configureInWorkspace(
      context,
      request({ detect: true }),
    );
    expect(result).toEqual({ ok: false, error: failure });
  });

  it("passes a write failure through", async () => {
    const { context, writeConfig } = setup();
    const failure = new AnalysisInputError("op", { userMessage: "disk" });
    writeConfig.mockResolvedValue(err(failure) as never);
    const result = await configureInWorkspace(
      context,
      request({ apply: true, test_runner: { command: ["x"] } }),
    );
    expect(result).toEqual({ ok: false, error: failure });
  });
});
