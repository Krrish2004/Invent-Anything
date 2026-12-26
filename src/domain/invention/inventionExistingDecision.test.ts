import { describe, expect, it } from "vitest";
import {
  decideInventionNodeInputSchema,
  decisionInputOf,
} from "./inventionDecideRequest.js";
import { decideNode } from "./inventionDecision.js";
import {
  inventionEventSchema,
  replayInventionEvents,
} from "./inventionEvents.js";
import type { InventionEvent } from "./inventionEvents.js";
import { existingBuildOutcome } from "./inventionExisting.js";
import { inventionLedgerSchema } from "./inventionLedger.js";
import type { InventionLedger } from "./inventionLedger.js";
import { applyInventionCommand } from "./inventionMethod.js";
import { inventionLedgerProblems } from "./inventionModel.js";
import { inventionStatuses } from "./inventionStatus.js";
import { startInvention } from "./inventionUnderstanding.js";

const sources = [{ basis: "observed" as const, reference: "r" }];
const knowledge = { what_it_is: "w", what_it_does: "d", sources };
const existing = {
  source: {
    kind: "package" as const,
    ecosystem: "npm" as const,
    name: "zod",
    version: "4.1.0",
  },
  license: "MIT",
};
const unit = {
  kind: "buildable" as const,
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 1,
  depends_on: [],
};
const pin = { digest: "c".repeat(64), detail: "lock entry" };

const apply = (
  ledger: InventionLedger,
  command: Parameters<typeof applyInventionCommand>[1],
) => {
  const result = applyInventionCommand(ledger, command);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};
const fresh = () =>
  apply(startInvention("n", "g"), {
    kind: "record_knowledge",
    node_id: "1",
    knowledge,
  });

describe("existing leaves in decide", () => {
  it("accepts an existing buildable with no files and keeps it in the ledger", () => {
    const parsed = decideInventionNodeInputSchema.parse({
      workspace: "/w",
      node_id: "1",
      expected_revision: 2,
      decision: { ...unit, existing },
    });
    const input = decisionInputOf(parsed.decision);
    const result = decideNode(fresh(), "1", input);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.nodes["1"]?.decision).toMatchObject({ existing });
    expect(inventionLedgerProblems(result.value)).toEqual([]);
    expect(inventionLedgerSchema.safeParse(result.value).success).toBe(true);
  });

  it("refuses existing together with files", () => {
    const result = decideNode(fresh(), "1", {
      ...unit,
      existing,
      files: ["src/a.ts"],
    });
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error.rule).toBe("not_buildable");
    expect(result.error.message).toContain("pinned, not built");
  });

  it("leaves an old buildable without existing unchanged", () => {
    const result = decideNode(fresh(), "1", { ...unit, files: ["src/a.ts"] });
    if (!result.ok) throw new Error(result.error.message);
    const decision = result.value.nodes["1"]?.decision;
    expect(decision).toEqual({ ...unit, files: ["src/a.ts"] });
    expect(decision).not.toHaveProperty("existing");
  });

  it("replays a logged decide and pinned build, and counts the leaf complete", () => {
    const outcome = existingBuildOutcome(existing.source, pin, 4, "1");
    if (!outcome.ok) throw new Error("expected ok");
    const commands = [
      { kind: "record_knowledge" as const, node_id: "1", knowledge },
      {
        kind: "decide" as const,
        node_id: "1",
        decision: { ...unit, existing },
      },
      { kind: "record_build" as const, node_id: "1", outcome: outcome.value },
    ];
    let ledger = startInvention("n", "g");
    const events: InventionEvent[] = [
      {
        revision: 1,
        at: "2026-01-01T00:00:00Z",
        operation: "start_invention",
        command: { kind: "start", name: "n", goal: "g" },
      },
    ];
    for (const command of commands) {
      ledger = apply(ledger, command);
      events.push(
        inventionEventSchema.parse({
          revision: ledger.revision,
          at: "2026-01-01T00:00:01Z",
          operation: command.kind,
          command,
        }),
      );
    }
    const replayed = replayInventionEvents(events);
    if (!replayed.ok) throw new Error(replayed.error);
    expect(replayed.value).toEqual(ledger);
    expect(ledger.nodes["1"]?.build).toMatchObject({
      pin,
      interface_digest: pin.digest,
      files: [],
    });
    expect(inventionStatuses(ledger).get("1")).toBe("complete");
  });
});
