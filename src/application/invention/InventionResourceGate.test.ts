import { describe, expect, it, vi } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import {
  allowedConcurrency,
  memoryRefusal,
  resourceGuardSettings,
  type MemoryFacts,
} from "../../domain/invention/inventionResourceGuard.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import {
  memoryStops,
  resourceGate,
  whenMemoryAllows,
  widthGate,
  type GateEnvironment,
  type GateLabel,
  type InventionResourcePorts,
  type MemoryReader,
} from "./InventionResourceGate.js";

/** The settings of an environment that names none: a 1536 floor, a 2048 reserve, 1024 for a worker. */
const DEFAULTS = resourceGuardSettings({});
const RESULT = projectInvention(startInvention("Thing", "goal"));

/** A reader that reports one available amount per call, in turn, repeating the last. */
const reading = (...availableMb: number[]) => {
  let call = 0;
  return vi.fn(async (): Promise<MemoryFacts | undefined> => {
    const index = Math.min(call, availableMb.length - 1);
    call += 1;
    return { availableMb: availableMb[index] };
  });
};

/** The ports as the composition root wires them, over a reader and an environment the test controls. */
const portsOver = (
  readMemory: MemoryReader,
  environment: GateEnvironment = {},
): InventionResourcePorts => ({
  resourceGate: (requested, label) =>
    resourceGate(readMemory, environment, requested, label),
});

/** A port that lets every request stand and records what it was asked. */
const openPort = () =>
  vi.fn(async (requested: number, _label: GateLabel) =>
    ok({ concurrency: requested }),
  );

/** A pass with this concurrency and no sentence. */
const kept = (concurrency: number) => ok({ concurrency });

/** The guard's own sentences under the default settings, which the gate must carry unchanged. */
const lowering = (requested: number, availableMb: number): string =>
  allowedConcurrency(requested, { availableMb }, DEFAULTS).reason ?? "";
const refusalAt = (availableMb: number): string =>
  memoryRefusal({ availableMb }, DEFAULTS) ?? "";

describe("resourceGate", () => {
  it("keeps the request and reads nothing without a reader or with the guard off", async () => {
    const none = await resourceGate(undefined, {}, 3, "builders");
    expect(none).toStrictEqual(kept(3));
    const read = reading(100);
    const off = { REA_IA_MIN_FREE_MB: "0" };
    const unguarded = await resourceGate(read, off, 3, "builders");
    expect(unguarded).toStrictEqual(kept(3));
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps the request when the memory is unknown or the reader fails", async () => {
    const unknown: MemoryReader[] = [
      async () => undefined,
      async () => ({}),
      async () => ({ totalMb: 16_000, swapFreeMb: 0 }),
      async () => ({ availableMb: Number.NaN }),
      async () => {
        throw new Error("meminfo is unreadable");
      },
      () => {
        throw new Error("the reader broke before it returned");
      },
    ];
    for (const read of unknown) {
      const answer = await resourceGate(read, {}, 8, "reverify");
      expect(answer).toStrictEqual(kept(8));
    }
  });

  it("keeps the request when memory has room for it, reading once", async () => {
    const read = reading(8192);
    const roomy = await resourceGate(read, {}, 3, "builders");
    expect(roomy).toStrictEqual(kept(3));
    expect(read).toHaveBeenCalledTimes(1);
    // At the floor exactly work may start, and a single worker is never lowered.
    const single = await resourceGate(reading(1536), {}, 1, "planners");
    expect(single).toStrictEqual(kept(1));
  });

  it("lowers the request to what fits and carries the guard's sentence", async () => {
    const lowered = await resourceGate(reading(5119), {}, 3, "builders");
    expect(lowered).toStrictEqual(
      ok({ concurrency: 2, limitation: lowering(3, 5119) }),
    );
    expect(lowering(3, 5119)).toContain(
      "Memory allows a concurrency of 2, not the requested 3",
    );
    // Above the floor with no room over the reserve, the answer is the minimum of 1.
    const least = await resourceGate(reading(2000), {}, 3, "survey");
    expect(least).toStrictEqual(
      ok({ concurrency: 1, limitation: lowering(3, 2000) }),
    );
    expect(lowering(3, 2000)).toContain("No worker fits above the reserve");
  });

  it("refuses under the floor with the guard's message, as the label's operation", async () => {
    const facts = { totalMb: 15_921, availableMb: 900, swapFreeMb: 0 };
    const message = memoryRefusal(facts, DEFAULTS);
    expect(message).toContain("Only 900 MiB of the machine's 15921 MiB");
    const cases: readonly (readonly [GateLabel, string])[] = [
      ["builders", "dispatch_invention"],
      ["planners", "plan_invention"],
      ["reverify", "reverify_invention"],
      ["survey", "survey_invention_tests"],
    ];
    for (const [label, operation] of cases) {
      const refused = await resourceGate(async () => facts, {}, 2, label);
      if (refused.ok) throw new Error(`expected a refusal of ${label}`);
      expect(refused.error).toBeInstanceOf(AnalysisInputError);
      const error = refused.error as AnalysisInputError;
      expect(error.operation, label).toBe(operation);
      expect(error.conformsToInputContract).toBe(true);
      expect(error.userMessage).toBe(message);
      // The input was right: the remedy is the same call again, not a corrected one.
      expect(error.remediationAction).toContain("repeat the same call");
      expect(error.remediationAction).toContain("REA_IA_MIN_FREE_MB=0");
    }
  });

  it("reads the floor, the reserve and the worker size from the environment", async () => {
    const environment = {
      REA_IA_MIN_FREE_MB: "4096",
      REA_IA_RESERVE_MB: "0",
      REA_IA_WORKER_MB: "512",
    };
    const refused = await resourceGate(reading(4095), environment, 2, "survey");
    expect(!refused.ok && refused.error.userMessage).toContain(
      "under the 4096 MiB floor",
    );
    const lowered = await resourceGate(reading(4096), environment, 9, "survey");
    expect(lowered.ok && lowered.value.concurrency).toBe(8);
    expect(lowered.ok && lowered.value.limitation).toContain(
      "each worker is counted as 512 MiB",
    );
  });

  it("returns a request under 1 as it is, without reading the memory", async () => {
    const read = reading(100);
    for (const requested of [0, -2, 0.5]) {
      const answer = await resourceGate(read, {}, requested, "builders");
      expect(answer, String(requested)).toStrictEqual(kept(requested));
    }
    const none = await resourceGate(read, {}, Number.NaN, "builders");
    expect(none.ok && Number.isNaN(none.value.concurrency)).toBe(true);
    expect(read).not.toHaveBeenCalled();
  });
});

describe("whenMemoryAllows", () => {
  const work = { label: "reverify", concurrency: 3 } as const;
  const answer = async () => ok(RESULT);

  it("runs as asked without the port", async () => {
    const run = vi.fn(async (_concurrency: number) => ok(RESULT));
    const result = await whenMemoryAllows({}, work, run);
    expect(result).toStrictEqual(ok(RESULT));
    expect(run.mock.calls).toEqual([[3]]);
  });

  it("asks for one worker when the call has no concurrency", async () => {
    const gate = openPort();
    const run = vi.fn(async (_concurrency: number) => ok(RESULT));
    await whenMemoryAllows({ resourceGate: gate }, { label: "builders" }, run);
    expect(gate.mock.calls).toEqual([[1, "builders"]]);
    expect(run.mock.calls).toEqual([[1]]);
  });

  it("runs a preview as asked without asking, even under the floor", async () => {
    const gate = openPort();
    const run = vi.fn(async (_concurrency: number) => ok(RESULT));
    const preview = { ...work, starts: false };
    await whenMemoryAllows({ resourceGate: gate }, preview, run);
    await whenMemoryAllows(portsOver(reading(900)), preview, run);
    expect(gate).not.toHaveBeenCalled();
    expect(run.mock.calls).toEqual([[3], [3]]);
    // `starts: true` is a call that starts work, the same as leaving it out.
    const starting = { ...work, starts: true };
    await whenMemoryAllows({ resourceGate: gate }, starting, run);
    expect(gate.mock.calls).toEqual([[3, "reverify"]]);
  });

  it("refuses under the floor before the call runs", async () => {
    const run = vi.fn(async (_concurrency: number) => ok(RESULT));
    const refused = await whenMemoryAllows(portsOver(reading(900)), work, run);
    expect(!refused.ok && refused.error).toBeInstanceOf(AnalysisInputError);
    expect(!refused.ok && refused.error.userMessage).toBe(refusalAt(900));
    expect(refusalAt(900)).toContain("under the 1536 MiB floor");
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses as the operation the boundary names, else as the label's", async () => {
    const run = vi.fn(async (_concurrency: number) => ok(RESULT));
    const invent = { label: "planners", operation: "invent" } as const;
    const low = portsOver(reading(900));
    const refused = await whenMemoryAllows(low, invent, run);
    if (refused.ok) throw new Error("expected a refusal of invent");
    expect(refused.error).toBeInstanceOf(AnalysisInputError);
    const error = refused.error as AnalysisInputError;
    expect(error.operation).toBe("invent");
    expect(error.userMessage).toBe(refusalAt(900));
    expect(error.remediationAction).toContain("repeat the same call");
    expect(error.conformsToInputContract).toBe(true);
    const plain = await whenMemoryAllows(low, { label: "planners" }, run);
    if (plain.ok) throw new Error("expected a refusal of the plan");
    const labelled = plain.error as AnalysisInputError;
    expect(labelled.operation).toBe("plan_invention");
    expect(run).not.toHaveBeenCalled();
    // The name matters only to a refusal: with memory free the call runs.
    const roomy = portsOver(reading(8192));
    const ran = await whenMemoryAllows(roomy, invent, run);
    expect(ran).toStrictEqual(ok(RESULT));
    expect(run.mock.calls).toEqual([[1]]);
  });

  it("keeps the error's own message when it renames a refusal that has no user message", async () => {
    const bare = async () => err(new AnalysisInputError("plan_invention"));
    const ports = { resourceGate: bare };
    const adopt = { label: "reverify", operation: "adopt_invention" } as const;
    const refused = await whenMemoryAllows(ports, adopt, answer);
    if (refused.ok) throw new Error("expected a refusal of the adoption");
    const error = refused.error as AnalysisInputError;
    expect(error.operation).toBe("adopt_invention");
    expect(error.userMessage).toBe("Invalid analysis input for plan_invention");
  });

  it("returns the call's own result when memory has room for the request", async () => {
    const answered = ok(RESULT);
    const ports = portsOver(reading(8192));
    const result = await whenMemoryAllows(ports, work, async () => answered);
    expect(result).toBe(answered);
  });

  it("runs with the lowered concurrency and adds the sentence after the call's own", async () => {
    const own = { ...RESULT, limitations: ["Node 1.2's rebuild failed."] };
    const run = vi.fn(async (_concurrency: number) => ok(own));
    const result = await whenMemoryAllows(portsOver(reading(5119)), work, run);
    if (!result.ok) throw result.error;
    expect(run.mock.calls).toEqual([[2]]);
    expect(result.value.limitations).toEqual([
      "Node 1.2's rebuild failed.",
      lowering(3, 5119),
    ]);
    expect(result.value.revision).toBe(RESULT.revision);
    expect(own.limitations).toHaveLength(1);
  });

  it("starts the limitations of a result that had none", async () => {
    const ports = portsOver(reading(3072));
    const result = await whenMemoryAllows(ports, work, answer);
    expect(result.ok && result.value.limitations).toEqual([lowering(3, 3072)]);
    expect(RESULT.limitations).toBeUndefined();
  });

  it("returns a failed call as it is, lowered or not", async () => {
    const failed = err(new AnalysisInputError("op", { userMessage: "no" }));
    const run = async () => failed;
    const ports = portsOver(reading(5119, 8192));
    expect(await whenMemoryAllows(ports, work, run)).toBe(failed);
    expect(await whenMemoryAllows(ports, work, run)).toBe(failed);
  });
});

describe("widthGate", () => {
  const items = ["1.1", "1.2", "1.3"];

  it("takes what was wanted without the port, and nothing for a wanted under 1", async () => {
    const gate = widthGate({}, "builders");
    expect(await gate.take(items, 2)).toEqual(["1.1", "1.2"]);
    expect(await gate.take(items, 9)).toEqual(items);
    expect(await gate.take(items, 0)).toEqual([]);
    expect(await gate.take(items, -1)).toEqual([]);
    expect(await gate.take(items, Number.NaN)).toEqual([]);
    expect(await gate.take([], 3)).toEqual([]);
    expect(gate.notes()).toEqual([]);
  });

  it("asks only for what could start: the smaller of wanted and waiting", async () => {
    const port = openPort();
    const gate = widthGate({ resourceGate: port }, "planners");
    await gate.take(items, 9);
    await gate.take(items, 2);
    await gate.take(items, 0);
    await gate.take([], 2);
    expect(port.mock.calls).toEqual([
      [3, "planners"],
      [2, "planners"],
    ]);
  });

  it("takes fewer when memory has room for fewer, and notes the lowest once", async () => {
    const gate = widthGate(portsOver(reading(5119, 3072, 8192)), "builders");
    expect(await gate.take(items, 3)).toEqual(["1.1", "1.2"]);
    expect(await gate.take(items, 3)).toEqual(["1.1"]);
    expect(await gate.take(items, 3)).toEqual(items);
    expect(gate.notes()).toEqual([
      `${lowering(3, 3072)} IA started fewer builders at once 2 time(s) in this call; this was the lowest.`,
    ]);
  });

  it("keeps the lowest sentence when a later turn is lowered less", async () => {
    const gate = widthGate(portsOver(reading(3072, 5119)), "planners");
    await gate.take(items, 3);
    await gate.take(items, 3);
    expect(gate.notes()).toEqual([
      `${lowering(3, 3072)} IA started fewer planners at once 2 time(s) in this call; this was the lowest.`,
    ]);
  });

  it("takes nothing under the floor, keeps the first message, and takes again once memory is back", async () => {
    const gate = widthGate(portsOver(reading(900, 800, 8192)), "planners");
    expect(await gate.take(items, 2)).toEqual([]);
    expect(await gate.take(items, 2)).toEqual([]);
    expect(await gate.take(items, 2)).toEqual(["1.1", "1.2"]);
    expect(gate.notes()).toEqual([
      `${refusalAt(900)} IA started no new planners while memory was under that floor.`,
    ]);
  });

  it("lists the lowering before the floor, and names each label's workers", async () => {
    const rebuilds = widthGate(portsOver(reading(900, 3072)), "reverify");
    await rebuilds.take(items, 3);
    await rebuilds.take(items, 3);
    expect(rebuilds.notes()).toEqual([
      `${lowering(3, 3072)} IA started fewer rebuilds at once 1 time(s) in this call; this was the lowest.`,
      `${refusalAt(900)} IA started no new rebuilds while memory was under that floor.`,
    ]);
    const survey = widthGate(portsOver(reading(900)), "survey");
    await survey.take(items, 1);
    expect(survey.notes()).toEqual([
      `${refusalAt(900)} IA started no new survey workers while memory was under that floor.`,
    ]);
  });

  it("never takes more than was asked, whatever the port answers", async () => {
    const eager = async () => ok({ concurrency: 9 });
    const negative = async () => ok({ concurrency: -1 });
    const more = widthGate({ resourceGate: eager }, "builders");
    const less = widthGate({ resourceGate: negative }, "builders");
    expect(await more.take(items, 1)).toEqual(["1.1"]);
    expect(await less.take(items, 2)).toEqual([]);
    // Two workers run, so a port that answers 9 leaves room for the one wanted, not for 7.
    expect(await more.take(items, 1, 2)).toEqual(["1.1"]);
  });

  it("uses the error's own message when a port refuses without a user message", async () => {
    const bare = async () => err(new AnalysisInputError("plan_invention"));
    const gate = widthGate({ resourceGate: bare }, "planners");
    expect(await gate.take(items, 1)).toEqual([]);
    expect(gate.notes()).toEqual([
      "Invalid analysis input for plan_invention IA started no new planners while memory was under that floor.",
    ]);
  });
});

describe("widthGate with workers still running", () => {
  const items = ["1.1", "1.2", "1.3"];

  it("asks for the workers still running and the new ones together", async () => {
    const port = vi.fn(async (_requested: number, _label: GateLabel) =>
      ok({ concurrency: 1, limitation: "Memory allows 1." }),
    );
    const gate = widthGate({ resourceGate: port }, "planners");
    expect(await gate.take(items, 1, 2)).toEqual([]);
    expect(await gate.take(items, 3, 0)).toEqual(["1.1"]);
    expect(await gate.take(items, 2, 1)).toEqual([]);
    expect(port.mock.calls).toEqual([
      [3, "planners"],
      [3, "planners"],
      [3, "planners"],
    ]);
    expect(gate.notes()).toEqual([
      "Memory allows 1. IA started fewer planners at once 3 time(s) in this call; this was the lowest.",
    ]);
  });

  it("refills a pool only while memory has room for all of it", async () => {
    const gate = widthGate(portsOver(reading(2500, 5119, 8192)), "planners");
    // Over the floor, but no worker fits above the reserve: with two running, none starts.
    expect(await gate.take(items, 1, 2)).toEqual([]);
    // Room for two in all, and one runs: one of the two wanted starts.
    expect(await gate.take(items, 2, 1)).toEqual(["1.1"]);
    // Room for all three: the free slot is filled.
    expect(await gate.take(items, 1, 2)).toEqual(["1.1"]);
    expect(lowering(3, 2500)).toContain("No worker fits above the reserve");
    expect(gate.notes()).toEqual([
      `${lowering(3, 2500)} IA started fewer planners at once 2 time(s) in this call; this was the lowest.`,
    ]);
  });

  it("starts one worker above the floor when nothing runs, however little room there is", async () => {
    const gate = widthGate(portsOver(reading(2500)), "planners");
    expect(await gate.take(items, 3, 0)).toEqual(["1.1"]);
    expect(await gate.take(items, 3)).toEqual(["1.1"]);
  });

  it("starts nothing under the floor, whatever runs", async () => {
    const gate = widthGate(portsOver(reading(900)), "builders");
    expect(await gate.take(items, 1, 2)).toEqual([]);
    expect(gate.notes()).toEqual([
      `${refusalAt(900)} IA started no new builders while memory was under that floor.`,
    ]);
  });

  it("takes a count that is no count as nothing running", async () => {
    const port = openPort();
    const gate = widthGate({ resourceGate: port }, "builders");
    expect(await gate.take(items, 2, -1)).toEqual(["1.1", "1.2"]);
    expect(await gate.take(items, 2, Number.NaN)).toEqual(["1.1", "1.2"]);
    expect(port.mock.calls).toEqual([
      [2, "builders"],
      [2, "builders"],
    ]);
  });
});

describe("memoryStops", () => {
  it("is false and leaves the tally alone with no port, enough memory or an unknown memory", async () => {
    const tally: { notStarted?: string[] } = {};
    expect(await memoryStops({}, tally)).toBe(false);
    expect(await memoryStops(portsOver(reading(8192)), tally)).toBe(false);
    // Too little for a second worker, but over the floor: lowering is not a stop.
    expect(await memoryStops(portsOver(reading(2000)), tally)).toBe(false);
    const unknown = portsOver(async () => undefined);
    expect(await memoryStops(unknown, tally)).toBe(false);
    expect(tally).toStrictEqual({});
  });

  it("is false under the floor when the guard is switched off", async () => {
    const tally: { notStarted?: string[] } = {};
    const off = portsOver(reading(100), { REA_IA_MIN_FREE_MB: "0" });
    expect(await memoryStops(off, tally)).toBe(false);
    expect(tally).toStrictEqual({});
  });

  it("is true under the floor and adds the refusal after the lines already there", async () => {
    const earlier = "Node 1: the planner could not start (x), so IA stopped.";
    const tally: { notStarted?: string[] } = { notStarted: [earlier] };
    expect(await memoryStops(portsOver(reading(900)), tally)).toBe(true);
    expect(tally.notStarted).toEqual([
      earlier,
      `${refusalAt(900)} IA stopped before starting more work; rerun when memory is free.`,
    ]);
    const fresh: { notStarted?: string[] } = {};
    expect(await memoryStops(portsOver(reading(900)), fresh)).toBe(true);
    expect(fresh.notStarted).toHaveLength(1);
  });

  it("uses the error's own message when a port refuses without a user message", async () => {
    const bare = async () => err(new AnalysisInputError("plan_invention"));
    const tally: { notStarted?: string[] } = {};
    expect(await memoryStops({ resourceGate: bare }, tally)).toBe(true);
    expect(tally.notStarted).toEqual([
      "Invalid analysis input for plan_invention IA stopped before starting more work; rerun when memory is free.",
    ]);
  });
});
