import { describe, expect, it, vi } from "vitest";
import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../../domain/analysisErrorCore.js";
import { isDecisionFault } from "../../domain/invention/inventionDecisionFault.js";
import {
  flakyIssue,
  isFlakyRefusal,
} from "../../domain/invention/inventionFlake.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  repeatPolicyOf,
  repeatSettings,
  runRepeated,
  suiteLimitNow,
  testLimitNow,
} from "./InventionRepeatRuns.js";
import type { RunResult } from "./InventionRunStart.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const OPERATION = "submit_invention_build";
const BOOT = ["make", "boot", "TEST=irq"];
const ONCE = { passes: 1, retries: 0 };
const THRICE = { passes: 3, retries: 1 };
const pass = {
  exit_code: 0,
  duration_ms: 100,
  timed_out: false,
  output_tail: "boot ok",
};
const fail = { ...pass, exit_code: 1, output_tail: "FAIL boot irq" };
const refused = new AnalysisInputError(OPERATION, { userMessage: "no make" });

/** A run function that gives the scripted results in turn; `signals` holds what each call was given. */
const scripted = (...results: RunResult[]) => {
  const signals: (AbortSignal | undefined)[] = [];
  const run = async (signal?: AbortSignal): Promise<RunResult> => {
    const next = results[signals.length];
    signals.push(signal);
    if (next === undefined) throw new Error("the script has no further run");
    return next;
  };
  return { run, signals };
};

const leaf = (id: string, duration_ms: number): InventionNode => ({
  node_id: id,
  title: `Node ${id}`,
  goal: "goal",
  knowledge: null,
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
    files: [{ path: `${id}.c`, sha256: "a".repeat(64), loc: 1 }],
    test_files: [],
    loc: 1,
    test_command: ["make", "test"],
    exit_code: 0,
    duration_ms,
    upstream_build_ids: [],
  },
});
const fresh = startInvention("Thing", "goal");
const ledger: InventionLedger = {
  ...fresh,
  nodes: {
    "1": fresh.nodes["1"] as InventionNode,
    "1.1": leaf("1.1", 100_000),
    "1.2": leaf("1.2", 150_000),
  },
};

interface Parts {
  /** What the store's `readConfig` answers; the store has no such member without it. */
  readonly config?: unknown;
  /** The ports the probe has. */
  readonly probe?: object;
  readonly ledger?: InventionLedger | null;
}

/** A context whose store answers with the given config result and ledger, and whose probe has only the given ports. */
const contextOf = (parts: Parts): InventionServiceContext => {
  const { config, probe = {} } = parts;
  const store = {
    read: async () => ok(parts.ledger ?? null),
    write: async () => ok(null),
    ...(config !== undefined && { readConfig: async () => config }),
  };
  return {
    store: store as unknown as InventionLedgerStore,
    probe: probe as unknown as InventionBuildProbe,
    queue: new WorkspaceQueue(),
  };
};
const limits = (test_limits: object) => ({ config: ok({ test_limits }) });

describe("runRepeated", () => {
  it("is one call of run for one pass and no retry", async () => {
    const passing = scripted(ok(pass));
    const about = { command: BOOT, policy: ONCE };
    expect(await runRepeated(passing.run, about)).toEqual(ok(pass));
    expect(passing.signals).toHaveLength(1);
    const failing = scripted(ok(fail));
    expect(await runRepeated(failing.run, about)).toEqual(ok(fail));
    expect(failing.signals).toHaveLength(1);
  });

  it("gives the last of three passes with the durations summed", async () => {
    const last = { ...pass, duration_ms: 7, output_tail: "third" };
    const { run, signals } = scripted(
      ok(pass),
      ok({ ...pass, duration_ms: 250 }),
      ok(last),
    );
    const controller = new AbortController();
    const result = await runRepeated(
      run,
      { command: BOOT, policy: THRICE },
      controller.signal,
    );
    expect(result).toEqual(ok({ ...last, duration_ms: 357 }));
    expect(signals).toEqual([
      controller.signal,
      controller.signal,
      controller.signal,
    ]);
  });

  it("refuses a failure then a pass as flaky, with the mark and no decision fault", async () => {
    const { run, signals } = scripted(ok(fail), ok(pass));
    const result = await runRepeated(run, {
      command: BOOT,
      policy: { passes: 1, retries: 1 },
    });
    expect(signals).toHaveLength(2);
    if (result.ok) throw new Error("the flaky run was accepted");
    const refusal = result.error as AnalysisInputError;
    expect(refusal).toBeInstanceOf(AnalysisInputError);
    expect(refusal.operation).toBe(OPERATION);
    expect(refusal.conformsToInputContract).toBe(true);
    expect(refusal.issues).toEqual([flakyIssue]);
    expect(refusal.userMessage).toBe(
      "The test command passed 1 of 2 runs on unchanged files, so it is flaky and IA recorded nothing: make boot TEST=irq. Find the race or the timing assumption; a rerun is not a fix.",
    );
    expect(isFlakyRefusal(refusal)).toBe(true);
    // The planner did nothing wrong, so the refusal is no decision fault.
    expect(isDecisionFault(refusal)).toBe(false);
  });

  it("refuses passes then a failure as flaky and runs no further", async () => {
    const { run, signals } = scripted(ok(pass), ok(pass), ok(fail), ok(pass));
    const result = await runRepeated(run, { command: BOOT, policy: THRICE });
    expect(signals).toHaveLength(3);
    expect(!result.ok && isFlakyRefusal(result.error)).toBe(true);
    expect(!result.ok && result.error.userMessage).toContain(
      "passed 2 of 3 runs",
    );
  });

  it("gives the first of two failures as it is", async () => {
    const first = { ...fail, output_tail: "first failure" };
    const second = { ...fail, duration_ms: 900, output_tail: "second" };
    const { run, signals } = scripted(ok(first), ok(second));
    const result = await runRepeated(run, { command: BOOT, policy: THRICE });
    expect(result).toEqual(ok(first));
    expect(signals).toHaveLength(2);
  });

  it("uses a batch projection only once regardless of the retry policy", async () => {
    const verdict = ok({ ...fail, batched: true as const });
    const { run, signals } = scripted(verdict);
    expect(
      await runRepeated(run, { command: ["runner"], policy: THRICE }),
    ).toEqual(verdict);
    expect(signals).toHaveLength(1);
  });

  it("counts a run that timed out as a failure", async () => {
    const hung = { ...pass, exit_code: null, timed_out: true };
    const late = { ...pass, timed_out: true };
    const { run } = scripted(ok(hung), ok(late));
    const result = await runRepeated(run, { command: BOOT, policy: THRICE });
    expect(result).toEqual(ok(hung));
  });
});

describe("runRepeated when a run cannot go on", () => {
  it("ends at once with an error result", async () => {
    const { run, signals } = scripted(ok(pass), err(refused), ok(pass));
    const result = await runRepeated(run, { command: BOOT, policy: THRICE });
    expect(!result.ok && result.error).toBe(refused);
    expect(signals).toHaveLength(2);
  });

  it("ends with a cancellation when the signal is aborted before the verdict", async () => {
    const controller = new AbortController();
    const signals: (AbortSignal | undefined)[] = [];
    const run = async (signal?: AbortSignal): Promise<RunResult> => {
      signals.push(signal);
      controller.abort("stop");
      return ok(pass);
    };
    const result = await runRepeated(
      run,
      { command: BOOT, policy: THRICE },
      controller.signal,
    );
    expect(signals).toEqual([controller.signal]);
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisCancelledError);
    expect(!result.ok && result.error.cause).toBe("stop");
  });

  it("keeps the verdict of a run that decided it, aborted or not", async () => {
    const controller = new AbortController();
    const run = async (): Promise<RunResult> => {
      controller.abort("stop");
      return ok(pass);
    };
    const about = { command: BOOT, policy: ONCE };
    const result = await runRepeated(run, about, controller.signal);
    expect(result).toEqual(ok(pass));
  });
});

describe("repeatSettings", () => {
  it("reads the repeat and the retries from the config's test_limits block", async () => {
    const context = contextOf(limits({ boot_repeat: 5, retries: 0 }));
    expect(await repeatSettings(context, "/w", OPERATION)).toEqual({
      bootRepeat: 5,
      retries: 0,
    });
    const partly = contextOf(limits({ retries: 3 }));
    expect(await repeatSettings(partly, "/w", OPERATION)).toEqual({
      bootRepeat: 1,
      retries: 3,
    });
  });

  it("keeps a single run without a readable test limits block", async () => {
    const defaults = { bootRepeat: 1, retries: 0 };
    const contexts = [
      contextOf({ config: ok({}) }),
      contextOf({}),
      contextOf({ config: err(refused) }),
    ];
    for (const context of contexts)
      expect(await repeatSettings(context, "/w", OPERATION)).toEqual(defaults);
  });

  it("asks the store for the workspace and the operation it was given", async () => {
    const readConfig = vi.fn(async () => ok({}));
    const context = contextOf({});
    const store = { ...context.store, readConfig } as InventionLedgerStore;
    await repeatSettings({ ...context, store }, "/w", "reverify_invention");
    expect(readConfig).toHaveBeenCalledWith("/w", "reverify_invention");
  });
});

describe("repeatPolicyOf", () => {
  const at = { workspace: "/w", operation: OPERATION, command: BOOT };
  const reading = (answer: unknown) => vi.fn(async () => answer);
  const policyOf = async (parts: Parts, command: readonly string[] = BOOT) => {
    const result = await repeatPolicyOf(contextOf(parts), { ...at, command });
    if (!result.ok) throw result.error;
    return result.value;
  };

  it("uses the configured repeat when the probe cannot read side files", async () => {
    const config = limits({ boot_repeat: 3 });
    expect(await policyOf(config)).toEqual({ passes: 3, retries: 1 });
    expect(await policyOf({})).toEqual({ passes: 1, retries: 0 });
  });

  it("lets the repeat file of the boot test set its passes", async () => {
    const readSideFile = reading(ok("# racy\n6\n"));
    const parts = { ...limits({ boot_repeat: 3 }), probe: { readSideFile } };
    expect(await policyOf(parts)).toEqual({ passes: 6, retries: 1 });
    expect(readSideFile).toHaveBeenCalledWith(
      "/w",
      "tests/boot_irq.repeat",
      OPERATION,
    );
    expect(await policyOf({ probe: { readSideFile } })).toEqual({
      passes: 6,
      retries: 0,
    });
  });

  it("uses the configured repeat when the boot test has no repeat file", async () => {
    const readSideFile = reading(ok(undefined));
    const parts = { ...limits({ boot_repeat: 3 }), probe: { readSideFile } };
    expect(await policyOf(parts)).toEqual({ passes: 3, retries: 1 });
  });

  it("reads no file for a host test or a chain of commands", async () => {
    const readSideFile = reading(ok("6"));
    const parts = { ...limits({ boot_repeat: 3 }), probe: { readSideFile } };
    const host = await policyOf(parts, ["make", "test"]);
    expect(host).toEqual({ passes: 1, retries: 1 });
    const chain = ["sh", "-c", "make boot TEST=a && make boot TEST=b"];
    expect(await policyOf(parts, chain)).toEqual({ passes: 3, retries: 1 });
    expect(readSideFile).not.toHaveBeenCalled();
  });

  it("refuses a repeat file that does not parse, with the parser's message", async () => {
    const probe = { readSideFile: reading(ok("often\n")) };
    const result = await repeatPolicyOf(contextOf({ probe }), at);
    if (result.ok) throw new Error("the bad repeat file was accepted");
    expect(result.error).toBeInstanceOf(AnalysisInputError);
    expect(result.error.userMessage).toBe(
      'The repeat file of the boot test is not valid: tests/boot_irq.repeat:1: expected one whole number from 1 to 20, the passes in a row this boot test needs, but the line is "often"',
    );
    expect(isFlakyRefusal(result.error)).toBe(false);
  });

  it("returns the error of a side file that cannot be read", async () => {
    const probe = { readSideFile: reading(err(refused)) };
    const result = await repeatPolicyOf(contextOf({ probe }), at);
    expect(!result.ok && result.error).toBe(refused);
  });
});

describe("testLimitNow and suiteLimitNow", () => {
  const at = { workspace: "/w", operation: OPERATION };
  const loaded = { loadAverage: async () => ({ load: 20, cpus: 8 }) };

  it("keeps fixed limits without a configured policy even with load and duration data", async () => {
    const context = contextOf({ ledger, probe: loaded });
    expect(await testLimitNow(context, { ...at, recordedMs: 2_000 })).toBe(
      300_000,
    );
    expect(await suiteLimitNow(context, "/w", OPERATION)).toBe(300_000);
  });

  it("limits a test by its recorded duration and the configured factor", async () => {
    const context = contextOf(limits({ timeout_factor: 2 }));
    expect(await testLimitNow(context, { ...at, recordedMs: 30_000 })).toBe(
      60_000,
    );
    expect(await testLimitNow(context, { ...at, recordedMs: 100 })).toBe(
      20_000,
    );
    const capped = contextOf(limits({ test_timeout_ms: 45_000 }));
    expect(await testLimitNow(capped, { ...at, recordedMs: 30_000 })).toBe(
      45_000,
    );
  });

  it("stretches both limits with the machine's load", async () => {
    const context = contextOf({ ...limits({}), probe: loaded });
    expect(await testLimitNow(context, at)).toBe(750_000);
    expect(await testLimitNow(context, { ...at, recordedMs: 2000 })).toBe(
      50_000,
    );
    expect(await suiteLimitNow(context, "/w", OPERATION)).toBe(750_000);
  });

  it("stretches nothing when the load is unknown or its port fails", async () => {
    const blind = { loadAverage: async () => ({ load: undefined, cpus: 8 }) };
    expect(
      await testLimitNow(contextOf({ ...limits({}), probe: blind }), at),
    ).toBe(300_000);
    const broken = {
      loadAverage: async () => {
        throw new Error("no /proc");
      },
    };
    expect(
      await testLimitNow(contextOf({ ...limits({}), probe: broken }), at),
    ).toBe(300_000);
  });

  it("grows the suite limit with the recorded durations of the ledger", async () => {
    const context = contextOf({ ledger, ...limits({}) });
    expect(await suiteLimitNow(context, "/w", OPERATION)).toBe(1_000_000);
    const loose = contextOf({ ledger, ...limits({ timeout_factor: 1 }) });
    expect(await suiteLimitNow(loose, "/w", OPERATION)).toBe(300_000);
    const wide = limits({ suite_timeout_ms: 2_000_000 });
    const long = contextOf({ ledger, ...wide });
    expect(await suiteLimitNow(long, "/w", OPERATION)).toBe(2_000_000);
  });

  it("uses the configured suite limit when the ledger cannot be read", async () => {
    const context = contextOf(limits({ suite_timeout_ms: 600_000 }));
    const read = async () => err(refused);
    const store = { ...context.store, read } as InventionLedgerStore;
    const limit = await suiteLimitNow({ ...context, store }, "/w", OPERATION);
    expect(limit).toBe(600_000);
  });
});
