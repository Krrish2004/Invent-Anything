import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  allowedConcurrency,
  memoryRefusal,
  resourceGuardSettings,
  type MemoryFacts,
} from "../../domain/invention/inventionResourceGuard.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { err, ok, type Result } from "../../domain/result.js";

/** Reads the machine's memory facts now; undefined when the platform does not report them. */
export type MemoryReader = () => Promise<MemoryFacts | undefined>;

/** The environment that holds the guard's settings, such as `process.env`. */
export type GateEnvironment = Readonly<Record<string, string | undefined>>;

/** What a gated call is about to start. */
export type GateLabel = "builders" | "planners" | "reverify" | "survey";

/** The concurrency a call may use, with a sentence for its limitations when memory lowered it. */
interface GatePass {
  readonly concurrency: number;
  readonly limitation?: string;
}

type Gated = Promise<Result<GatePass, AnalysisError>>;
type Outcome = Promise<Result<InventionResult, AnalysisError>>;

/** Probe port for the resource gate: `resourceGate` bound to the memory reader and the environment where the service is composed. */
export interface InventionResourcePorts {
  /** Ask before work starts: a refusal under the memory floor, else the concurrency to use. Absent means no gate. */
  readonly resourceGate?: (requested: number, label: GateLabel) => Gated;
}

/** The operation a refusal is reported under, and what the workers are called in a sentence. */
interface GatedWork {
  readonly operation: string;
  readonly workers: string;
}

const GATED: Readonly<Record<GateLabel, GatedWork>> = {
  builders: { operation: "dispatch_invention", workers: "builders" },
  planners: { operation: "plan_invention", workers: "planners" },
  reverify: { operation: "reverify_invention", workers: "rebuilds" },
  survey: { operation: "survey_invention_tests", workers: "survey workers" },
};

/** What a caller does about a memory refusal: the same call again, later. The input was right. */
const WAIT_FOR_MEMORY =
  "Close other programs or wait until more memory is available, then repeat the same call; setting REA_IA_MIN_FREE_MB=0 in the environment that starts REA switches the guard off.";

/** The refusal of `operation`, in the form every invention workflow refuses with. */
const refuseAs = (operation: string, userMessage: string) =>
  err<AnalysisError>(
    new AnalysisInputError(operation, {
      userMessage,
      remediationAction: WAIT_FOR_MEMORY,
      conformsToInputContract: true,
    }),
  );

const messageOf = (error: AnalysisError): string =>
  error.userMessage ?? error.message;

/** The memory facts, or undefined when the reader fails: a reading IA cannot take changes nothing. */
const factsFrom = async (
  readMemory: MemoryReader,
): Promise<MemoryFacts | undefined> => {
  try {
    return await readMemory();
  } catch {
    return undefined;
  }
};

/**
 * Ask the resource guard before `label` work starts. Under the memory floor the answer is a refusal
 * that carries the guard's message, and tells the caller to repeat the call when memory is free, so
 * the call stops before it starts anything. Else it is the concurrency to use: `requested`, or
 * less, with the guard's sentence for the result's limitations, when memory has room for fewer
 * workers. The request stands, with no sentence, when there is no reader, the guard is switched off
 * (`REA_IA_MIN_FREE_MB=0`), the memory is unknown (no `/proc/meminfo`), or `requested` is under 1
 * and so starts nothing.
 */
export const resourceGate = async (
  readMemory: MemoryReader | undefined,
  environment: GateEnvironment,
  requested: number,
  label: GateLabel,
): Gated => {
  const settings = resourceGuardSettings(environment);
  const idle = Number.isNaN(requested) || requested < 1;
  if (readMemory === undefined || settings.minFreeMb <= 0 || idle)
    return ok({ concurrency: requested });
  const facts = await factsFrom(readMemory);
  const refusal = memoryRefusal(facts, settings);
  if (refusal !== undefined) return refuseAs(GATED[label].operation, refusal);
  const { concurrency, reason } = allowedConcurrency(
    requested,
    facts,
    settings,
  );
  return ok({
    concurrency,
    ...(reason !== undefined && { limitation: reason }),
  });
};

/** The port's answer; without the port every request stands. */
const ask = (
  ports: InventionResourcePorts,
  requested: number,
  label: GateLabel,
): Gated =>
  ports.resourceGate?.(requested, label) ??
  Promise.resolve(ok({ concurrency: requested }));

/**
 * Run a call behind the gate. A call that starts work is refused under the memory floor before
 * `run`: as `operation` when the boundary names its own tool, else as the label's. Otherwise `run`
 * gets the concurrency memory allows for `concurrency` (1 when the call has none) and a lowering is
 * added to the result's limitations. `starts: false` marks a preview, which always runs as asked.
 */
export const whenMemoryAllows = async (
  ports: InventionResourcePorts,
  work: {
    readonly label: GateLabel;
    readonly operation?: string;
    readonly starts?: boolean;
    readonly concurrency?: number;
  },
  run: (concurrency: number) => Outcome,
): Outcome => {
  const requested = work.concurrency ?? 1;
  if (work.starts === false) return run(requested);
  const pass = await ask(ports, requested, work.label);
  if (!pass.ok)
    return work.operation === undefined
      ? pass
      : refuseAs(work.operation, messageOf(pass.error));
  const { concurrency, limitation } = pass.value;
  const result = await run(concurrency);
  if (!result.ok || limitation === undefined) return result;
  const limitations = [...(result.value.limitations ?? []), limitation];
  return ok({ ...result.value, limitations });
};

/** The gate of one call's loop. */
interface WidthGate {
  /**
   * The first of `items` that may start now: at most `wanted`, fewer when memory has room for
   * fewer, none under the floor. `running` is how many workers of this loop have not finished yet.
   */
  readonly take: <T>(
    items: readonly T[],
    wanted: number,
    running?: number,
  ) => Promise<T[]>;
  /** The sentences for the result's limitations: the lowest concurrency memory allowed, then the floor that held work back. */
  readonly notes: () => string[];
}

/**
 * The gate for a loop that starts `label` workers turn by turn. Each turn asks again, because
 * memory changes while a call runs, and asks for the whole pool: the workers still running and the
 * new ones together. So a pool that is full is refilled only while memory has room for all of it,
 * and with nothing running one worker may always start above the floor. Under the floor a turn
 * starts nothing: the workers already running finish, and the loop goes on as it does when nothing
 * is ready.
 */
export const widthGate = (
  ports: InventionResourcePorts,
  label: GateLabel,
): WidthGate => {
  const { workers } = GATED[label];
  let lowest: Required<GatePass> | undefined;
  let lowered = 0;
  let held: string | undefined;
  return {
    take: async <T>(
      items: readonly T[],
      wanted: number,
      running = 0,
    ): Promise<T[]> => {
      const requested = Math.min(wanted, items.length);
      if (Number.isNaN(requested) || requested < 1) return [];
      // A count that is no count (under 0, NaN) is taken as nothing running.
      const busy = running > 0 ? running : 0;
      const pass = await ask(ports, requested + busy, label);
      if (!pass.ok) {
        held ??= `${messageOf(pass.error)} IA started no new ${workers} while memory was under that floor.`;
        return [];
      }
      const { concurrency, limitation } = pass.value;
      if (limitation !== undefined) {
        lowered += 1;
        if (lowest === undefined || concurrency < lowest.concurrency)
          lowest = { concurrency, limitation };
      }
      // A port may lower the request, never raise it: limits and budgets rest on `wanted`.
      const room = Math.min(requested, concurrency - busy);
      return items.slice(0, Math.max(0, room));
    },
    notes: () => {
      const fewer = `IA started fewer ${workers} at once ${lowered} time(s) in this call; this was the lowest.`;
      return [
        ...(lowest === undefined ? [] : [`${lowest.limitation} ${fewer}`]),
        ...(held === undefined ? [] : [held]),
      ];
    },
  };
};

/**
 * For `ia invent`, before a round or a dispatch call: true when memory is under the floor. The
 * refusal is added to `tally.notStarted`, which ends the run cleanly, with its result, its costs
 * and this line in the limitations; a later run continues.
 */
export const memoryStops = async (
  ports: InventionResourcePorts,
  tally: { notStarted?: string[] },
): Promise<boolean> => {
  const pass = await ask(ports, 1, "planners");
  if (pass.ok) return false;
  tally.notStarted = [
    ...(tally.notStarted ?? []),
    `${messageOf(pass.error)} IA stopped before starting more work; rerun when memory is free.`,
  ];
  return true;
};
