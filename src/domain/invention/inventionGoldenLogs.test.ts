import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  inventionEventSchema,
  replayInventionEvents,
} from "./inventionEvents.js";

const dir = join(process.cwd(), "tests/fixtures/invention/golden");
const read = (name: string) => readFileSync(join(dir, name), "utf8");
const logs = ["basic", "reshape", "growth", "v5", "v6", "v7", "v8"];

// These fixtures are written once by tests/fixtures/invention/golden/generate.ts
// and are never regenerated here: a failure means replay of an old log broke.
describe("golden invention event logs", () => {
  it.each(logs)("%s replays to its expected ledger", (name) => {
    const events = read(`${name}.jsonl`)
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => inventionEventSchema.parse(JSON.parse(line)));
    expect(events.length).toBeGreaterThan(1);
    expect(events.length).toBeLessThanOrEqual(40);
    const replayed = replayInventionEvents(events);
    if (!replayed.ok) throw new Error(replayed.error);
    expect(replayed.value).toEqual(JSON.parse(read(`${name}.ledger.json`)));
  });

  it("growth keeps a pre-v5 insert without integration", () => {
    const inserts = read("growth.jsonl")
      .split("\n")
      .filter((line) => line.includes('"kind":"insert"'))
      .map((line) => JSON.parse(line).command);
    expect(inserts[0]).not.toHaveProperty("integration");
    expect(inserts[1]).toHaveProperty("integration", "none");
  });
});
