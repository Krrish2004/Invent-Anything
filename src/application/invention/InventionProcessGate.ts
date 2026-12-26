import { setTimeout as delay } from "node:timers/promises";

import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../../domain/analysisErrorCore.js";
import {
  allowedConcurrency,
  memoryRefusal,
  type MemoryFacts,
  type ResourceGuardSettings,
} from "../../domain/invention/inventionResourceGuard.js";
import { err, ok, type Result } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";

/** The operation the gate's errors name: the one the test command adapter behind these ports names. */
const OPERATION = "submit_invention_build";
/** How often a waiting start looks at memory again. */
const DEFAULT_POLL_MS = 2000;
/** How long memory may stay under the floor, with nothing of IA running, before a start fails. */
const DEFAULT_MAX_WAIT_MS = 300_000;
const MS_PER_SECOND = 1000;
/** The `observed.fault` of the gate's refusal: memory stayed short, so the process was not started. */
const MEMORY_SHORT = "memory_short";
/** What a caller does about the refusal: the same call again, later. The sentence of `InventionResourceGate.ts`. */
const WAIT_FOR_MEMORY =
  "Close other programs or wait until more memory is available, then repeat the same call; setting REA_IA_MIN_FREE_MB=0 in the environment that starts REA switches the guard off.";

/** What the gate reads and, as test seams, the time it keeps. */
export interface ProcessGateOptions {
  /** The machine's memory now; undefined when it cannot be read. */
  readonly memory: () => Promise<MemoryFacts | undefined>;
  readonly settings: ResourceGuardSettings;
  /** Test seams; the defaults are a real timer, a monotonic clock, 2000 and 300_000. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly now?: () => number;
  readonly pollMs?: number;
  readonly maxWaitMs?: number;
}

type Outcome<T> = Promise<Result<T, AnalysisError>>;
/** A probe member that may start a process. */
type Port<A extends unknown[], T> = (...args: A) => Outcome<T>;
type Signal = AbortSignal | undefined;

const realSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  delay(ms, undefined, signal === undefined ? {} : { signal });

const cancelled = (signal: AbortSignal): AnalysisError =>
  new AnalysisCancelledError(OPERATION, {
    cause: signal.reason,
    userMessage:
      "The call was cancelled while IA waited for memory to start a process.",
  });

/** The floor refusal for a start, with how long memory stayed under the floor; its issue marks it for `isMemoryRefusal`. */
const shortOfMemory = (refusal: string, shortMs: number): AnalysisError =>
  new AnalysisInputError(
    OPERATION,
    {
      userMessage: `${refusal} Memory stayed under the floor for ${Math.round(shortMs / MS_PER_SECOND)} s with nothing of IA running, so IA did not start the process.`,
      remediationAction: WAIT_FOR_MEMORY,
      conformsToInputContract: true,
    },
    [
      {
        path: ["workspace"],
        reason: "invalid_value",
        observed: { fault: MEMORY_SHORT },
      },
    ],
  );

/** True for the gate's refusal (IA did not start the process); read from the structured issue, never from the text. */
export const isMemoryRefusal = (error: AnalysisError): boolean =>
  error instanceof AnalysisInputError &&
  error.issues.some((issue) => {
    const seen = issue.observed;
    return (
      typeof seen === "object" &&
      seen !== null &&
      (seen as { fault?: unknown }).fault === MEMORY_SHORT
    );
  });

/** The caller's abort signal among a port's arguments: an argument itself, or the `signal` of an options object. */
const signalIn = (args: readonly unknown[]): Signal => {
  for (const arg of args) {
    const held =
      typeof arg === "object" && arg !== null && "signal" in arg
        ? arg.signal
        : arg;
    if (held instanceof AbortSignal) return held;
  }
  return undefined;
};

/**
 * One count of the gated starts that are running, shared by every gated member of a probe. A
 * start takes a slot when it is first in line, memory is at or above the floor, and memory
 * allows the running starts plus one; until then it looks at memory again every `pollMs`.
 */
class ProcessGate {
  readonly #options: ProcessGateOptions;
  readonly #sleep: NonNullable<ProcessGateOptions["sleep"]>;
  readonly #now: () => number;
  readonly #pollMs: number;
  readonly #maxWaitMs: number;
  #running = 0;
  /** The starts not yet admitted, in arrival order; only the first may take a slot. */
  readonly #waiting: symbol[] = [];
  /** The first and the latest look of a stretch under the floor with nothing running. */
  #short: { readonly since: number; readonly seen: number } | undefined;
  /** The reading of memory in flight. Readings of their own could end in any order, and a start that looked before the one ahead of it would sleep a whole poll. */
  #reading: Promise<MemoryFacts | undefined> | undefined;

  constructor(options: ProcessGateOptions) {
    this.#options = options;
    this.#sleep = options.sleep ?? realSleep;
    this.#now = options.now ?? (() => performance.now());
    this.#pollMs = options.pollMs ?? DEFAULT_POLL_MS;
    this.#maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  }

  /** The port behind this gate. Every argument is forwarded, so a new port parameter needs no change here. */
  hold<A extends unknown[], T>(port: Port<A, T>): Port<A, T> {
    return (...args) => this.#run(() => port(...args), signalIn(args));
  }

  /** Run the start once memory allows one more process, and give its slot back when it ends. */
  async #run<T>(start: () => Outcome<T>, signal: Signal): Outcome<T> {
    const admitted = await this.#admit(signal);
    if (!admitted.ok) return admitted;
    try {
      return await start();
    } finally {
      this.#running -= 1;
    }
  }

  /** Wait in line until a look admits the start; an error when the caller cancelled or memory stayed short. */
  async #admit(signal: Signal): Outcome<null> {
    const ticket = Symbol("start");
    this.#waiting.push(ticket);
    try {
      for (;;) {
        const looked = await this.#look(ticket, signal);
        if (!looked.ok) return looked;
        if (looked.value) return ok(null);
        await this.#pause(signal);
      }
    } finally {
      // An admitted start has already left the line.
      const place = this.#waiting.indexOf(ticket);
      if (place >= 0) this.#waiting.splice(place, 1);
    }
  }

  /** One look at memory: true when the start took a slot, false when it has to look again. */
  async #look(ticket: symbol, signal: Signal): Outcome<boolean> {
    const { settings } = this.#options;
    const facts = await this.#read();
    const refusal = memoryRefusal(facts, settings);
    const givenUp = this.#noteLook(refusal);
    const wanted = this.#running + 1;
    // The check and the count are one synchronous stretch, so two starts cannot take one slot.
    if (
      refusal === undefined &&
      this.#waiting[0] === ticket &&
      allowedConcurrency(wanted, facts, settings).concurrency >= wanted
    ) {
      this.#waiting.shift();
      this.#running = wanted;
      return ok(true);
    }
    // A start the gate holds back answers its caller's abort; an admitted one leaves that to the port.
    if (signal?.aborted === true) return err(cancelled(signal));
    return givenUp === undefined ? ok(false) : err(givenUp);
  }

  /** The memory facts now. Starts that look together share one reading, so their looks happen in arrival order. */
  async #read(): Promise<MemoryFacts | undefined> {
    const reading = (this.#reading ??= this.#facts());
    const facts = await reading;
    if (this.#reading === reading) this.#reading = undefined;
    return facts;
  }

  /** One reading; a reader that fails counts as a machine that does not report its memory. */
  async #facts(): Promise<MemoryFacts | undefined> {
    try {
      return await this.#options.memory();
    } catch {
      return undefined;
    }
  }

  /** Note a look; the refusal to give once memory has stayed under the floor, with nothing running, for the whole wait. */
  #noteLook(refusal: string | undefined): AnalysisError | undefined {
    if (refusal === undefined || this.#running > 0) {
      this.#short = undefined;
      return undefined;
    }
    const at = this.#now();
    const last = this.#short;
    // A stretch nobody looked at for the whole wait (or two polls) is not known to have lasted.
    const fresh = Math.max(this.#maxWaitMs, 2 * this.#pollMs);
    const since =
      last !== undefined && at - last.seen <= fresh ? last.since : at;
    this.#short = { since, seen: at };
    return at - since >= this.#maxWaitMs
      ? shortOfMemory(refusal, at - since)
      : undefined;
  }

  /** Sleep one poll; an abort ends the sleep early and the next look answers it. */
  async #pause(signal: Signal): Promise<void> {
    try {
      await this.#sleep(this.#pollMs, signal);
    } catch (cause) {
      if (signal?.aborted !== true) throw cause;
    }
  }
}

/**
 * The probe with its process-starting members (`runTest`, `runReport`, `redCheck`,
 * `mutationCheck`, `confirmMutant`) held back by memory. A start waits, in arrival order, while
 * memory allows fewer processes than are running plus one. It fails with the floor message once
 * memory has stayed under the floor for `maxWaitMs` with nothing of IA running; starts that
 * follow fail at their first look until memory is back. Every other member is the same function,
 * and the returned probe carries the one count: share it to share the gate.
 * With the guard off (`minFreeMb` 0) the probe itself is returned. Composition wraps the probe
 * only on Linux; on a Linux machine whose reading has no available memory no start is held back.
 */
export const gateProcessStarts = (
  probe: InventionBuildProbe,
  options: ProcessGateOptions,
): InventionBuildProbe => {
  if (options.settings.minFreeMb <= 0) return probe;
  const gate = new ProcessGate(options);
  const { runReport, redCheck, mutationCheck, confirmMutant } = probe;
  return {
    ...probe,
    runTest: gate.hold(probe.runTest),
    ...(runReport && { runReport: gate.hold(runReport) }),
    ...(redCheck && { redCheck: gate.hold(redCheck) }),
    ...(mutationCheck && { mutationCheck: gate.hold(mutationCheck) }),
    ...(confirmMutant && { confirmMutant: gate.hold(confirmMutant) }),
  };
};
