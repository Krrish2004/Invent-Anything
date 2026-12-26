import { setImmediate as nextTurn } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../../domain/analysisErrorCore.js";
import { isDecisionFault } from "../../domain/invention/inventionDecisionFault.js";
import {
  memoryRefusal,
  type MemoryFacts,
} from "../../domain/invention/inventionResourceGuard.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import {
  gateProcessStarts,
  isMemoryRefusal,
  type ProcessGateOptions,
} from "./InventionProcessGate.js";

const WS = "/work/space";
const TIMEOUT_MS = 500;
/** The gate's own poll and maximum wait, which it keeps when its options name none. */
const DEFAULT_POLL_MS = 2000;
const DEFAULT_MAX_WAIT_MS = 300_000;
/** A floor of 100 MiB; above a reserve of 200 MiB each start counts as 100 MiB. */
const SETTINGS = { minFreeMb: 100, reserveMb: 200, workerMb: 100 };
const PLENTY: MemoryFacts = { availableMb: 1000 };
/** Above the floor, with room for one start above the reserve. */
const ROOM_FOR_ONE: MemoryFacts = { availableMb: 350 };
const UNDER_FLOOR: MemoryFacts = { totalMb: 2000, availableMb: 50 };
const POLL_MS = 1000;
const MAX_WAIT_MS = 3000;
/** The polls a start under the floor sleeps through before the gate gives up on it. */
const POLLS_TO_GIVE_UP = MAX_WAIT_MS / POLL_MS;
const MOST_POLLS = 20;
const pass: InventionTestRun = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};

type Run = Awaited<ReturnType<InventionBuildProbe["runTest"]>>;

/** Fake time: a sleeping start stays parked until `pass`, which moves the clock one poll on. */
const fakeTime = () => {
  let at = 0;
  let parked: (() => void)[] = [];
  const slept: number[] = [];
  /** The signal each sleep was given, in the order of `slept`. */
  const signals: (AbortSignal | undefined)[] = [];
  return {
    slept,
    signals,
    now: () => at,
    advance: (ms: number): void => {
      at += ms;
    },
    sleep: (ms: number, signal?: AbortSignal) =>
      new Promise<void>((wake) => {
        slept.push(ms);
        signals.push(signal);
        parked.push(wake);
      }),
    sleepers: () => parked.length,
    /** One poll later: wake every sleeping start and let it look at memory again. */
    pass: async (): Promise<void> => {
      const woken = parked;
      parked = [];
      at += POLL_MS;
      for (const wake of woken) wake();
      await nextTurn();
    },
  };
};

/** A `runTest` whose runs stay open until the test ends them by the first word of their command. */
const openRuns = () => {
  const started: string[] = [];
  const open = new Map<string, (run: Run) => void>();
  const runTest = vi.fn(
    (_workspace: string, command: readonly string[]) =>
      new Promise<Run>((resolve) => {
        const [name = ""] = command;
        started.push(name);
        open.set(name, resolve);
      }),
  );
  const end = (name: string): void =>
    open.get(name)?.(ok({ ...pass, output_tail: name }));
  return { started, runTest, end };
};

/** A gated probe over fake time and a memory reading the test can change. */
const setup = (
  facts: MemoryFacts | undefined,
  ports: Partial<InventionBuildProbe> = {},
) => {
  const time = fakeTime();
  const machine = { facts };
  const runs = openRuns();
  const probe = {
    measure: vi.fn(),
    runTest: runs.runTest,
    ...ports,
  } as unknown as InventionBuildProbe;
  const options: ProcessGateOptions = {
    memory: async () => machine.facts,
    settings: SETTINGS,
    sleep: time.sleep,
    now: time.now,
    pollMs: POLL_MS,
    maxWaitMs: MAX_WAIT_MS,
  };
  const gated = gateProcessStarts(probe, options);
  /** Start a test run named by the first word of its command. */
  const start = (name: string) => gated.runTest(WS, [name], TIMEOUT_MS);
  return { time, machine, runs, gated, start };
};

/** A gated `runTest` over fake time that keeps the gate's own poll and maximum wait. */
const withDefaults = (memory: ProcessGateOptions["memory"]) => {
  const time = fakeTime();
  const runs = openRuns();
  const probe = { runTest: runs.runTest } as unknown as InventionBuildProbe;
  const gated = gateProcessStarts(probe, {
    memory,
    settings: SETTINGS,
    sleep: time.sleep,
    now: time.now,
  });
  const start = (name: string) => gated.runTest(WS, [name], TIMEOUT_MS);
  return { time, runs, start };
};

/** Let fake time pass, a poll at a time, until the call settles; its result and the polls it took. */
const waitOut = async <T>(
  time: ReturnType<typeof fakeTime>,
  call: Promise<T>,
): Promise<{ value: T; polls: number }> => {
  const state = { settled: false };
  const mark = (): void => {
    state.settled = true;
  };
  void call.then(mark, mark);
  await nextTurn();
  let polls = 0;
  while (!state.settled && polls < MOST_POLLS) {
    await time.pass();
    polls += 1;
  }
  expect(state.settled, "the call never settled").toBe(true);
  return { value: await call, polls };
};

describe("gateProcessStarts", () => {
  const whole = () =>
    ({
      measure: vi.fn(),
      runTest: vi.fn(),
      runReport: vi.fn(),
      redCheck: vi.fn(),
      mutationCheck: vi.fn(),
      confirmMutant: vi.fn(),
      sandbox: vi.fn(),
      listTests: vi.fn(),
    }) as unknown as InventionBuildProbe;
  const roomy = { memory: async () => PLENTY, settings: SETTINGS };

  it("returns the probe itself when the guard is off", () => {
    const probe = whole();
    const off = { ...roomy, settings: { ...SETTINGS, minFreeMb: 0 } };
    expect(gateProcessStarts(probe, off)).toBe(probe);
  });

  it("holds the process-starting members and keeps the others the same functions", () => {
    const probe = whole();
    const gated = gateProcessStarts(probe, roomy);
    for (const member of ["measure", "sandbox", "listTests"] as const)
      expect(gated[member], member).toBe(probe[member]);
    const held = [
      "runTest",
      "runReport",
      "redCheck",
      "mutationCheck",
      "confirmMutant",
    ] as const;
    for (const member of held) {
      expect(gated[member], member).toBeTypeOf("function");
      expect(gated[member], member).not.toBe(probe[member]);
    }
  });

  it("adds no member the probe does not have", () => {
    const bare = {
      measure: vi.fn(),
      runTest: vi.fn(),
    } as unknown as InventionBuildProbe;
    const gated = gateProcessStarts(bare, roomy);
    expect(Object.keys(gated).sort()).toEqual(["measure", "runTest"]);
  });

  it("forwards every argument and hands back the port's own result", async () => {
    const red = ok({ ...pass, exit_code: 1 });
    const redCheck = vi.fn(async () => red);
    const mutation = ok({ mutants: 2, killed: 2, survivors: [] });
    const mutationCheck = vi.fn(async () => mutation);
    const report = ok({ run: pass, report: "<testsuites/>" });
    const runReport = vi.fn(async () => report);
    const { gated } = setup(PLENTY, { redCheck, mutationCheck, runReport });
    const { signal } = new AbortController();
    const files = ["a.ts"];
    expect(await gated.redCheck!(WS, files, ["t"], TIMEOUT_MS, signal)).toBe(
      red,
    );
    expect(redCheck).toHaveBeenCalledWith(WS, files, ["t"], TIMEOUT_MS, signal);
    const options = { timeoutMs: TIMEOUT_MS, maxMutants: 4, signal };
    expect(await gated.mutationCheck!(WS, files, ["t"], options)).toBe(
      mutation,
    );
    expect(mutationCheck).toHaveBeenCalledWith(WS, files, ["t"], options);
    const batch = ["t", "{report}"];
    expect(await gated.runReport!(WS, batch, TIMEOUT_MS)).toBe(report);
    expect(runReport).toHaveBeenCalledWith(WS, batch, TIMEOUT_MS);
  });

  it("lets every start through at once when the machine does not report its memory", async () => {
    const unreported: readonly (MemoryFacts | undefined)[] = [
      undefined,
      {},
      { totalMb: 2000 },
    ];
    for (const facts of unreported) {
      const { time, runs, start } = setup(facts);
      const calls = ["a", "b", "c"].map((name) => start(name));
      await nextTurn();
      expect(runs.started).toEqual(["a", "b", "c"]);
      expect(time.sleepers()).toBe(0);
      for (const name of runs.started) runs.end(name);
      expect((await Promise.all(calls)).every((run) => run.ok)).toBe(true);
    }
  });

  it("holds nothing back when the memory reader fails", async () => {
    const runTest = vi.fn(async () => ok(pass));
    const probe = { runTest } as unknown as InventionBuildProbe;
    const memory = vi.fn(async (): Promise<MemoryFacts> => {
      throw new Error("no meminfo");
    });
    const gated = gateProcessStarts(probe, { memory, settings: SETTINGS });
    expect(await gated.runTest(WS, ["a"], TIMEOUT_MS)).toEqual(ok(pass));
    expect(memory).toHaveBeenCalledTimes(1);
  });

  it("starts at once with its real timer and clock while memory has room", async () => {
    const runTest = vi.fn(async () => ok(pass));
    const probe = { runTest } as unknown as InventionBuildProbe;
    const gated = gateProcessStarts(probe, roomy);
    expect(await gated.runTest(WS, ["a"], TIMEOUT_MS)).toEqual(ok(pass));
    expect(runTest).toHaveBeenCalledWith(WS, ["a"], TIMEOUT_MS);
  });
});

describe("a start the gate holds back", () => {
  it("starts as many at once as memory has room for", async () => {
    const { time, runs, start } = setup({ availableMb: 450 });
    const calls = ["a", "b", "c"].map((name) => start(name));
    await nextTurn();
    expect(runs.started).toEqual(["a", "b"]);
    expect(time.sleepers()).toBe(1);
    runs.end("a");
    await calls[0];
    await time.pass();
    expect(runs.started).toEqual(["a", "b", "c"]);
    for (const name of ["b", "c"]) runs.end(name);
    expect((await Promise.all(calls)).every((run) => run.ok)).toBe(true);
  });

  it("waits until a running start ends, whichever member started it", async () => {
    const mutation = ok({ mutants: 1, killed: 1, survivors: [] });
    const mutationCheck = vi.fn(async () => mutation);
    const { time, runs, gated, start } = setup(ROOM_FOR_ONE, { mutationCheck });
    const first = start("a");
    const second = gated.mutationCheck!(WS, ["a.ts"], ["t"], {
      timeoutMs: TIMEOUT_MS,
      maxMutants: 4,
    });
    await nextTurn();
    expect(runs.started).toEqual(["a"]);
    expect(time.sleepers()).toBe(1);
    // A poll later the first run still holds the only slot.
    await time.pass();
    expect(mutationCheck).not.toHaveBeenCalled();
    runs.end("a");
    expect(await first).toEqual(ok({ ...pass, output_tail: "a" }));
    await time.pass();
    expect(await second).toBe(mutation);
    expect(time.slept).toEqual([POLL_MS, POLL_MS]);
  });

  it("admits a waiting start once memory is back above the floor", async () => {
    const { time, machine, runs, start } = setup(UNDER_FLOOR);
    const call = start("a");
    await nextTurn();
    await time.pass();
    expect(runs.started).toEqual([]);
    machine.facts = ROOM_FOR_ONE;
    await time.pass();
    expect(runs.started).toEqual(["a"]);
    runs.end("a");
    expect((await call).ok).toBe(true);
  });

  it("keeps arrival order: a later start does not overtake a waiting one", async () => {
    const { time, runs, start } = setup(ROOM_FOR_ONE);
    const first = start("a");
    const second = start("b");
    await nextTurn();
    runs.end("a");
    await first;
    // The slot is free, but "b" has waited longer and has not looked again yet.
    const third = start("c");
    await nextTurn();
    expect(runs.started).toEqual(["a"]);
    await time.pass();
    expect(runs.started).toEqual(["a", "b"]);
    runs.end("b");
    await second;
    await time.pass();
    expect(runs.started).toEqual(["a", "b", "c"]);
    runs.end("c");
    expect((await third).ok).toBe(true);
  });

  it("shares one reading among starts that look together, so they look in arrival order", async () => {
    const answers: ((facts: MemoryFacts) => void)[] = [];
    const memory = () =>
      new Promise<MemoryFacts>((answer) => {
        answers.push(answer);
      });
    const { time, runs, start } = withDefaults(memory);
    const calls = ["a", "b"].map((name) => start(name));
    await nextTurn();
    expect(answers).toHaveLength(1);
    // With a reading each, the later one could end first: "b" would look before "a" and sleep a poll.
    for (const answer of answers.toReversed()) answer(PLENTY);
    await nextTurn();
    expect(runs.started).toEqual(["a", "b"]);
    expect(time.sleepers()).toBe(0);
    for (const name of runs.started) runs.end(name);
    expect((await Promise.all(calls)).every((run) => run.ok)).toBe(true);
  });

  it("reads memory again for a start that comes after a reading ended", async () => {
    const memory = vi.fn(async () => PLENTY);
    const { runs, start } = withDefaults(memory);
    const first = start("a");
    await nextTurn();
    const second = start("b");
    await nextTurn();
    expect(memory).toHaveBeenCalledTimes(2);
    expect(runs.started).toEqual(["a", "b"]);
    for (const name of runs.started) runs.end(name);
    const results = await Promise.all([first, second]);
    expect(results.every((run) => run.ok)).toBe(true);
  });

  it("gives the slot back when the port rejects", async () => {
    const redCheck = vi.fn(async () => {
      throw new Error("boom");
    });
    const { time, runs, gated, start } = setup(ROOM_FOR_ONE, { redCheck });
    await expect(
      gated.redCheck!(WS, ["a.ts"], ["t"], TIMEOUT_MS),
    ).rejects.toThrow("boom");
    const next = start("a");
    await nextTurn();
    expect(runs.started).toEqual(["a"]);
    expect(time.sleepers()).toBe(0);
    runs.end("a");
    expect((await next).ok).toBe(true);
  });
});

describe("a start the gate gives up on", () => {
  it("fails with the floor message after the maximum wait with nothing running, and starts nothing", async () => {
    const { time, runs, start } = setup(UNDER_FLOOR);
    const { value, polls } = await waitOut(time, start("a"));
    expect(polls).toBe(POLLS_TO_GIVE_UP);
    expect(runs.started).toEqual([]);
    if (value.ok) throw new Error("the start was admitted");
    expect(value.error).toBeInstanceOf(AnalysisInputError);
    // The refusal carries the gate's own mark, and it is not a decision fault.
    expect(isMemoryRefusal(value.error)).toBe(true);
    expect(isDecisionFault(value.error)).toBe(false);
    expect(value.error.userMessage).toContain("under the 100 MiB floor");
    expect(value.error.userMessage).toBe(
      `${memoryRefusal(UNDER_FLOOR, SETTINGS)} Memory stayed under the floor for 3 s with nothing of IA running, so IA did not start the process.`,
    );
    expect(value.error).toHaveProperty(
      "remediationAction",
      expect.stringContaining("repeat the same call"),
    );
    // The mark is the structured issue: the same words alone are not the gate's refusal.
    const worded = new AnalysisInputError("submit_invention_build", {
      userMessage: String(value.error.userMessage),
    });
    expect(isMemoryRefusal(worded)).toBe(false);
  });

  it("keeps its default wait of five minutes, looking every two seconds", async () => {
    const { time, runs, start } = withDefaults(async () => UNDER_FLOOR);
    const call = start("a");
    await nextTurn();
    expect(time.slept).toEqual([DEFAULT_POLL_MS]);
    // The fake clock moves one test poll per `pass`: the next look comes 1 ms before the wait is over.
    time.advance(DEFAULT_MAX_WAIT_MS - POLL_MS - 1);
    await time.pass();
    expect(time.sleepers()).toBe(1);
    await time.pass();
    expect(time.sleepers()).toBe(0);
    const result = await call;
    if (result.ok) throw new Error("the start was admitted");
    expect(result.error.userMessage).toContain("for 301 s");
    expect(time.slept).toEqual([DEFAULT_POLL_MS, DEFAULT_POLL_MS]);
    expect(runs.started).toEqual([]);
  });

  it("gives up at its first look when the maximum wait is 0", async () => {
    const runTest = vi.fn(async () => ok(pass));
    const probe = { runTest } as unknown as InventionBuildProbe;
    const sleep = vi.fn(async () => {});
    const gated = gateProcessStarts(probe, {
      memory: async () => UNDER_FLOOR,
      settings: SETTINGS,
      sleep,
      maxWaitMs: 0,
    });
    const result = await gated.runTest(WS, ["a"], TIMEOUT_MS);
    if (result.ok) throw new Error("the start was admitted");
    expect(isMemoryRefusal(result.error)).toBe(true);
    expect(result.error.userMessage).toContain("for 0 s");
    expect(sleep).not.toHaveBeenCalled();
    expect(runTest).not.toHaveBeenCalled();
  });

  it("does not give up while a start of IA is still running", async () => {
    const { time, machine, runs, start } = setup(PLENTY);
    const first = start("a");
    await nextTurn();
    machine.facts = UNDER_FLOOR;
    const second = start("b");
    await nextTurn();
    for (let poll = 0; poll < POLLS_TO_GIVE_UP + 2; poll += 1)
      await time.pass();
    expect(time.sleepers()).toBe(1);
    runs.end("a");
    await first;
    // The wait is counted from the first look that finds nothing running.
    const { value, polls } = await waitOut(time, second);
    expect(polls).toBe(POLLS_TO_GIVE_UP + 1);
    expect(value.ok).toBe(false);
    expect(runs.started).toEqual(["a"]);
  });

  it("fails the next start at once while memory is still short, and waits again once it recovered", async () => {
    const { time, machine, runs, start } = setup(UNDER_FLOOR);
    await waitOut(time, start("a"));
    const next = await waitOut(time, start("b"));
    expect(next.polls).toBe(0);
    expect(next.value.ok).toBe(false);
    machine.facts = PLENTY;
    const recovered = start("c");
    await nextTurn();
    runs.end("c");
    expect((await recovered).ok).toBe(true);
    machine.facts = UNDER_FLOOR;
    const again = await waitOut(time, start("d"));
    expect(again.polls).toBe(POLLS_TO_GIVE_UP);
    expect(again.value.ok).toBe(false);
    expect(runs.started).toEqual(["c"]);
  });

  it("waits afresh when nobody looked at memory for longer than the maximum wait", async () => {
    const { time, start } = setup(UNDER_FLOOR);
    await waitOut(time, start("a"));
    time.advance(MAX_WAIT_MS + 1);
    const later = await waitOut(time, start("b"));
    expect(later.polls).toBe(POLLS_TO_GIVE_UP);
    expect(later.value.ok).toBe(false);
  });
});

describe("a caller that aborts", () => {
  it("gets a cancel error at once for a start the gate would hold back", async () => {
    const { time, runs, gated } = setup(UNDER_FLOOR);
    const reason = new Error("stop");
    const signal = AbortSignal.abort(reason);
    const result = await gated.runTest(WS, ["a"], TIMEOUT_MS, signal);
    if (result.ok) throw new Error("the start was admitted");
    expect(result.error).toBeInstanceOf(AnalysisCancelledError);
    expect(isMemoryRefusal(result.error)).toBe(false);
    expect(result.error.cause).toBe(reason);
    expect(runs.started).toEqual([]);
    expect(time.sleepers()).toBe(0);
  });

  it("gets a cancel error while its start waits, with the signal read from an options object", async () => {
    const confirmMutant = vi.fn(async () => ok({ survived: false }));
    const { time, runs, gated, start } = setup(ROOM_FOR_ONE, { confirmMutant });
    const first = start("a");
    const controller = new AbortController();
    const mutant = { file: "a.ts", line: 1, operator: "negate" };
    const waiting = gated.confirmMutant!(WS, mutant, ["t"], {
      timeoutMs: TIMEOUT_MS,
      signal: controller.signal,
    });
    await nextTurn();
    // The sleep gets the caller's signal, so an abort ends a real sleep early.
    expect(time.signals).toHaveLength(1);
    expect(time.signals[0]).toBe(controller.signal);
    controller.abort(new Error("stop"));
    await time.pass();
    const result = await waiting;
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisCancelledError);
    expect(confirmMutant).not.toHaveBeenCalled();
    // The cancelled start left the line, so the next one is first in it.
    runs.end("a");
    await first;
    const next = start("b");
    await nextTurn();
    expect(runs.started).toEqual(["a", "b"]);
    runs.end("b");
    expect((await next).ok).toBe(true);
  });

  it("is left to the port when memory allows its start", async () => {
    const { runs, gated } = setup(PLENTY);
    const signal = AbortSignal.abort(new Error("stop"));
    const call = gated.runTest(WS, ["a"], TIMEOUT_MS, signal);
    await nextTurn();
    expect(runs.runTest).toHaveBeenCalledWith(WS, ["a"], TIMEOUT_MS, signal);
    runs.end("a");
    expect((await call).ok).toBe(true);
  });

  it("ends a real sleep at once", async () => {
    const runTest = vi.fn(async () => ok(pass));
    const probe = { runTest } as unknown as InventionBuildProbe;
    const short = { memory: async () => UNDER_FLOOR, settings: SETTINGS };
    const gated = gateProcessStarts(probe, short);
    const controller = new AbortController();
    const call = gated.runTest(WS, ["a"], TIMEOUT_MS, controller.signal);
    // The start now sleeps on the real timer for its default poll of two seconds.
    await nextTurn();
    controller.abort(new Error("stop"));
    const result = await call;
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisCancelledError);
    expect(runTest).not.toHaveBeenCalled();
  });
});
