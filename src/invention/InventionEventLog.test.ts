import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { decideInventionNodeInputSchema } from "../domain/invention/inventionDecideRequest.js";
import { replayInventionEvents } from "../domain/invention/inventionEvents.js";
import type { InventionEvent } from "../domain/invention/inventionEvents.js";
import {
  appendInventionEvent,
  readInventionEvents,
} from "./InventionEventLog.js";

const sources = [{ basis: "observed" as const, reference: "r" }];
const split = decideInventionNodeInputSchema.parse({
  workspace: "/tmp/ws",
  node_id: "1",
  decision: {
    kind: "split",
    glue: "g",
    children: [
      { title: "Left", goal: "l" },
      { title: "Right", goal: "r" },
    ],
  },
}).decision;
const at = "2026-01-01T00:00:00.000Z";
const events: InventionEvent[] = [
  {
    revision: 1,
    at,
    operation: "start",
    command: { kind: "start", name: "n", goal: "g" },
  },
  {
    revision: 2,
    at,
    operation: "record_knowledge",
    command: {
      kind: "record_knowledge",
      node_id: "1",
      knowledge: { what_it_is: "a", what_it_does: "b", sources },
    },
  },
  {
    revision: 3,
    at,
    operation: "decide",
    command: { kind: "decide", node_id: "1", decision: split },
  },
];
const logPath = (root: string) => join(root, ".ia", "events.jsonl");
const appendAll = async (root: string) => {
  for (const event of events) {
    const done = await appendInventionEvent(root, event, "test");
    expect(done.ok).toBe(true);
  }
};

describe("InventionEventLog", () => {
  it("appends events, reads them back equal, and replays them", async () => {
    const root = await createTestTempDirectory("rea-ia-events-");
    await appendAll(root);
    const read = await readInventionEvents(root, "test");
    expect(read).toEqual({ ok: true, value: events });
    if (!read.ok) throw read.error;
    expect(replayInventionEvents(read.value).ok).toBe(true);
    const lines = (await readFile(logPath(root), "utf8")).trimEnd().split("\n");
    expect(lines).toHaveLength(3);
  });

  it("reads a missing file as an empty log", async () => {
    const root = await createTestTempDirectory("rea-ia-events-");
    expect(await readInventionEvents(root, "test")).toEqual({
      ok: true,
      value: [],
    });
  });

  it("creates .ia when it is missing and keeps existing lines", async () => {
    const root = await createTestTempDirectory("rea-ia-events-");
    await mkdir(join(root, ".ia"));
    await appendAll(root);
    const read = await readInventionEvents(root, "test");
    expect(read.ok && read.value).toHaveLength(3);
  });

  it.each([
    ["not json", "{oops"],
    ["schema mismatch", JSON.stringify({ revision: 0 })],
  ])("refuses a corrupt line (%s) naming its line number", async (_n, bad) => {
    const root = await createTestTempDirectory("rea-ia-events-");
    await appendAll(root);
    const good = JSON.stringify(events[0]);
    await writeFile(logPath(root), `${good}\n${bad}\n${good}\n`);
    const read = await readInventionEvents(root, "test");
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.error.constructor.name).toBe("AnalysisInputError");
    expect((read.error as { userMessage?: string }).userMessage).toMatch(
      /line 2\b/,
    );
  });

  it("refuses when the log cannot be read", async () => {
    const root = await createTestTempDirectory("rea-ia-events-");
    await mkdir(logPath(root), { recursive: true });
    const read = await readInventionEvents(root, "test");
    expect(read.ok).toBe(false);
  });
});
