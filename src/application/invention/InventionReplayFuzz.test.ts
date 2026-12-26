import { describe, expect, it } from "vitest";
import { eventCommand } from "./InventionEventEntries.js";
import {
  fuzzCommands,
  fuzzStart,
} from "../../../tests/fixtures/invention/commandFuzz.js";
import {
  inventionEventSchema,
  replayInventionEvents,
} from "../../domain/invention/inventionEvents.js";
import type { InventionEvent } from "../../domain/invention/inventionEvents.js";
import type { InventionCommand } from "../../domain/invention/inventionMethod.js";
import { applyInventionCommand } from "../../domain/invention/inventionMethod.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";

const SEEDS = Array.from({ length: 20 }, (_, index) => index + 1);
const COUNT = 60;
const AT = "2026-01-01T00:00:00.000Z";

/** The events the app would log for the commands, each written as JSON and parsed back. */
const logged = (seed: number, commands: readonly InventionCommand[]) => {
  const { name, goal } = fuzzStart(seed);
  let ledger = startInvention(name, goal);
  const raw = [
    {
      revision: 1,
      at: AT,
      operation: "start_invention",
      command: { kind: "start", name, goal },
    },
  ];
  for (const command of commands) {
    const applied = applyInventionCommand(ledger, command);
    if (!applied.ok) throw new Error(`${seed}: ${applied.error.message}`);
    ledger = applied.value;
    raw.push({
      revision: ledger.revision,
      at: AT,
      operation: command.kind,
      command: eventCommand(command) as never,
    });
  }
  // The schema fills defaults such as an empty depends_on, so only parsing is checked here.
  return raw.map((entry): InventionEvent => {
    const text = JSON.stringify(entry);
    const parsed = inventionEventSchema.safeParse(JSON.parse(text));
    if (!parsed.success)
      throw new Error(
        `seed ${seed} revision ${entry.revision}: ${parsed.error.message}\n${text}`,
      );
    return parsed.data;
  });
};

describe("replay fuzz", () => {
  it.each(SEEDS)("seed %i replays to the ledger it produced", (seed) => {
    const { commands, ledger } = fuzzCommands(seed, COUNT);
    expect(commands).toHaveLength(COUNT);
    const replayed = replayInventionEvents(logged(seed, commands));
    if (!replayed.ok) throw new Error(`seed ${seed}: ${replayed.error}`);
    expect(replayed.value).toEqual(ledger);
  });

  it("is deterministic per seed", () => {
    expect(fuzzCommands(7, COUNT).commands).toEqual(
      fuzzCommands(7, COUNT).commands,
    );
  });

  it("generates every command and decision kind across the seeds", () => {
    const kinds = new Set<string>();
    for (const seed of SEEDS)
      for (const command of fuzzCommands(seed, COUNT).commands) {
        kinds.add(command.kind);
        if (command.kind === "decide") kinds.add(command.decision.kind);
        if (command.kind === "record_build")
          kinds.add(command.outcome.passed ? "build_pass" : "build_fail");
      }
    expect([...kinds].sort()).toEqual(
      [
        "atomic_fact",
        "blocked",
        "buildable",
        "build_fail",
        "build_pass",
        "decide",
        "depend",
        "insert",
        "integration",
        "record_build",
        "record_knowledge",
        "regroup",
        "reopen",
        "split",
        "swap",
      ].sort(),
    );
  });
});
