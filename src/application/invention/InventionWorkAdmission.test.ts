import { describe, expect, it, vi } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import { activeRunOf } from "../../domain/invention/inventionRunOwners.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { WorkspaceQueue } from "./InventionServiceSupport.js";
import { admitWork } from "./InventionWorkAdmission.js";

const workspace = "/work/space";
const result = ok(projectInvention(startInvention("Thing", "goal")));
const interrupted = activeRunOf(
  "1234abcd",
  ["make", "test"],
  { pid: 17, started: "345" },
  "2026-01-01T00:00:00.000Z",
);

const setup = () => {
  const events: string[] = [];
  const progress = vi.fn((_event: InventionProgressEvent) => {
    events.push("progress");
  });
  const readActiveRuns = vi.fn(async (_root: string, _op: string) =>
    ok([interrupted]),
  );
  const resourceGate = vi.fn(async () => {
    events.push("memory");
    return ok({ concurrency: 2 });
  });
  const probe = {
    readActiveRuns,
    resourceGate,
    ownerAlive: async () => false,
    endRunProcesses: async () => {
      events.push("end");
      return 1;
    },
    clearActiveRun: async () => {
      events.push("clear");
    },
  };
  const context: InventionServiceContext = {
    store: { read: async () => ok(null), write: async () => ok(null) },
    probe: probe as unknown as InventionServiceContext["probe"],
    queue: new WorkspaceQueue(),
    progress,
  };
  const run = vi.fn(async (_width: number) => {
    events.push("run");
    return result;
  });
  return { context, run, events, readActiveRuns, progress };
};

const maintenance = [
  { operation: "reverify_invention", label: "reverify" },
  { operation: "survey_invention_tests", label: "survey" },
  { operation: "harden_invention", label: "survey", paid: true },
] as const;

describe("admitWork recovery", () => {
  it.each(maintenance)(
    "recovers once before $operation starts",
    async (work) => {
      const { context, run, events, readActiveRuns, progress } = setup();
      const outcome = await admitWork(
        context,
        { ...work, workspace, starts: true, concurrency: 4 },
        run,
      );
      expect(events).toEqual(["memory", "end", "clear", "progress", "run"]);
      expect(readActiveRuns).toHaveBeenCalledExactlyOnceWith(
        workspace,
        work.operation,
      );
      expect(progress).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "recovered",
          note: expect.any(String),
        }),
      );
      expect(run).toHaveBeenCalledWith(2);
      expect(outcome).toEqual(result);
    },
  );

  it("does not recover or start work on admission refusal", async () => {
    const { context, run, readActiveRuns } = setup();
    const failure = new AnalysisInputError("test", { userMessage: "busy" });
    const refusal = err(failure);
    const blocked = { ...context.probe, resourceGate: async () => refusal };
    const work = { ...maintenance[2], workspace, starts: true };
    const outcome = await admitWork({ ...context, probe: blocked }, work, run);
    expect(outcome.ok).toBe(false);
    expect(readActiveRuns).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("leaves active records alone for a preview", async () => {
    const { context, run, events, readActiveRuns } = setup();
    const work = { ...maintenance[2], workspace, starts: false };
    await admitWork(context, work, run);
    expect(events).toEqual(["run"]);
    expect(readActiveRuns).not.toHaveBeenCalled();
  });

  it.each(["plan_invention", "dispatch_invention", "invent"])(
    "leaves recovery to the plan and dispatch workflows for %s",
    async (operation) => {
      const { context, run, readActiveRuns } = setup();
      const label =
        operation === "dispatch_invention" ? "builders" : "planners";
      await admitWork(
        context,
        { workspace, operation, label, paid: true, starts: true },
        run,
      );
      expect(run).toHaveBeenCalledOnce();
      expect(readActiveRuns).not.toHaveBeenCalled();
    },
  );
});
