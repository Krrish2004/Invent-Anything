import { describe, expect, it, vi } from "vitest";
import {
  AnalysisInputError,
  AnalysisOutputError,
} from "../../domain/analysisErrorCore.js";
import type { InventionEvent } from "../../domain/invention/inventionEvents.js";
import type { InventionCommand } from "../../domain/invention/inventionMethod.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import {
  checkRevision,
  eventCommand,
  logEntries,
  scopeOf,
  type InventionServiceContext,
} from "./InventionEventEntries.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const WS = "/work/space";
const sources = [{ basis: "observed" as const, reference: "r" }];
const knowledge = { what_it_is: "x", what_it_does: "y", sources };
const contextWith = (
  appendEvent?: InventionLedgerStore["appendEvent"],
): InventionServiceContext => ({
  store: {
    read: async () => ok(null),
    write: async () => ok(null),
    ...(appendEvent === undefined ? {} : { appendEvent }),
  },
  probe: {} as InventionBuildProbe,
  queue: new WorkspaceQueue(),
});
const know = { kind: "record_knowledge" as const, node_id: "1", knowledge };

describe("scopeOf", () => {
  it("carries the expected revision only when the request gives one", () => {
    expect(scopeOf("op", { workspace: WS })).toEqual({
      operation: "op",
      workspace: WS,
    });
    expect(scopeOf("op", { workspace: WS, expected_revision: 3 })).toEqual({
      operation: "op",
      workspace: WS,
      expectedRevision: 3,
    });
  });
});

describe("eventCommand", () => {
  it("flattens a regroup decision's knowledge into the request fields", () => {
    const command: InventionCommand = {
      kind: "decide",
      node_id: "1",
      decision: {
        kind: "regroup",
        title: "Pair",
        goal: "pair goal",
        glue: "joins",
        knowledge,
        second: { title: "Rest", goal: "rest goal" },
      },
    };
    expect(eventCommand(command)).toEqual({
      kind: "decide",
      node_id: "1",
      decision: {
        kind: "regroup",
        title: "Pair",
        goal: "pair goal",
        glue: "joins",
        second: { title: "Rest", goal: "rest goal" },
        ...knowledge,
      },
    });
  });

  it("passes every other command through unchanged", () => {
    expect(eventCommand(know)).toBe(know);
  });
});

describe("checkRevision", () => {
  const ledger = { ...startInvention("Thing", "g"), revision: 4 };

  it("accepts a missing or matching expected revision", () => {
    expect(checkRevision({ operation: "op", workspace: WS }, ledger).ok).toBe(
      true,
    );
    const scope = { operation: "op", workspace: WS, expectedRevision: 4 };
    expect(checkRevision(scope, ledger).ok).toBe(true);
  });

  it("refuses a stale expected revision with the stale_revision rule", () => {
    const scope = { operation: "op", workspace: WS, expectedRevision: 2 };
    const result = checkRevision(scope, ledger);
    expect(result.ok).toBe(false);
    const error = result.ok ? undefined : result.error;
    expect(error).toBeInstanceOf(AnalysisInputError);
    const input = error as AnalysisInputError;
    expect(input.userMessage).toContain("revision 4, not 2");
    expect(input.issues[0]?.observed).toMatchObject({ rule: "stale_revision" });
  });
});

describe("logEntries", () => {
  const scope = { operation: "op", workspace: WS };
  const entries = [
    { revision: 5, command: know },
    { revision: 6, command: { ...know, node_id: "1.1" } },
  ];

  it("does nothing when the store keeps no event log", async () => {
    expect((await logEntries(contextWith(), scope, entries)).ok).toBe(true);
  });

  it("appends one event per entry, in order, with the operation", async () => {
    const seen: InventionEvent[] = [];
    const appendEvent = vi.fn(async (_ws: string, event: InventionEvent) => {
      seen.push(event);
      return ok(null);
    });
    const result = await logEntries(contextWith(appendEvent), scope, entries);
    expect(result.ok).toBe(true);
    expect(seen.map((event) => event.revision)).toEqual([5, 6]);
    expect(seen.every((event) => event.operation === "op")).toBe(true);
    expect(seen[1]?.command).toEqual({ ...know, node_id: "1.1" });
    expect(Number.isNaN(Date.parse(seen[0]?.at ?? ""))).toBe(false);
    expect(appendEvent.mock.calls[0]?.[0]).toBe(WS);
  });

  it("stops at the first failed append and says the ledger was saved", async () => {
    const failure = new AnalysisInputError("op", { userMessage: "disk full" });
    const appendEvent = vi.fn(async () => err(failure));
    const result = await logEntries(contextWith(appendEvent), scope, entries);
    expect(appendEvent).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(false);
    const error = result.ok ? undefined : result.error;
    expect(error).toBeInstanceOf(AnalysisOutputError);
    expect((error as AnalysisOutputError).userMessage).toBe(
      "The ledger was saved at revision 5, but its event was not recorded: disk full",
    );
  });
});
