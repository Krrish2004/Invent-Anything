import { describe, expect, it } from "vitest";
import {
  inventionEventSchema,
  replayInventionEvents,
} from "./inventionEvents.js";
import type { InventionEvent } from "./inventionEvents.js";
import { inventionLedgerSchema } from "./inventionLedger.js";
import { applyInventionCommand } from "./inventionMethod.js";
import type { InventionCommand } from "./inventionMethod.js";
import { nestedInventions } from "./inventionNested.js";
import { inventionStatuses } from "./inventionStatus.js";
import { startInvention } from "./inventionUnderstanding.js";

const knowledge = {
  what_it_is: "a",
  what_it_does: "b",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const unit = {
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 5,
  depends_on: [],
};
const at = "2026-01-01T00:00:00Z";
const digest = "d".repeat(64);
const pin = { digest, detail: "nested invention in mm" };
// The commands are plain objects cast to the command type, so this file type-checks whether or not
// the source union already has the `invention` member.
const commands = [
  { kind: "record_knowledge", node_id: "1", knowledge },
  {
    kind: "decide",
    node_id: "1",
    decision: {
      ...unit,
      existing: { source: { kind: "invention", path: "mm", runner: "c" } },
    },
  },
  {
    kind: "record_build",
    node_id: "1",
    outcome: {
      passed: true,
      files: [],
      test_files: [],
      test_command: ["ia-pin", "invention", "mm"],
      exit_code: 0,
      duration_ms: 3,
      interface_digest: digest,
      pin,
    },
  },
] as unknown as InventionCommand[];

// Start an invention, apply the commands, and log each one as the event the service would write.
const roundTrip = () => {
  const start = { kind: "start", name: "os", goal: "Boot and print." };
  const events: unknown[] = [
    { revision: 1, at, operation: "start", command: start },
  ];
  let ledger = startInvention(start.name, start.goal);
  for (const command of commands) {
    const applied = applyInventionCommand(ledger, command);
    if (!applied.ok) throw new Error(applied.error.message);
    ledger = applied.value;
    events.push({
      revision: ledger.revision,
      at,
      operation: command.kind,
      command,
    });
  }
  return { ledger, events: events as InventionEvent[] };
};

describe("a nested leaf in the event log", () => {
  it("replays to the ledger the commands gave", () => {
    const { ledger, events } = roundTrip();
    const replayed = replayInventionEvents(events);
    if (!replayed.ok) throw new Error(replayed.error);
    expect(replayed.value).toEqual(ledger);
    expect(ledger.revision).toBe(4);
  });

  it("is a complete, pinned nested leaf after the pin build", () => {
    const { ledger } = roundTrip();
    expect(inventionStatuses(ledger).get("1")).toBe("complete");
    expect(ledger.nodes["1"]?.build?.pin).toEqual(pin);
    expect(nestedInventions(ledger)).toEqual([
      { node_id: "1", path: "mm", runner: "c" },
    ]);
  });
});

// Needs a request of this item applied at run time: the `invention` member of the union in
// inventionExistingSource.ts. Until then both schemas refuse the nested source.
describe("a nested leaf in persisted data", () => {
  it("passes the ledger schema and the event schema", () => {
    const { ledger, events } = roundTrip();
    expect(inventionLedgerSchema.parse(ledger)).toEqual(ledger);
    for (const event of events)
      expect(inventionEventSchema.parse(event)).toEqual(event);
  });
});
