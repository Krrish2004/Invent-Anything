import { describe, expect, it } from "vitest";
import {
  inventionEventSchema,
  replayInventionEvents,
} from "./inventionEvents.js";
import type { InventionEvent } from "./inventionEvents.js";
import { applyInventionCommand } from "./inventionMethod.js";
import type { InventionCommand } from "./inventionMethod.js";
import {
  decideInventionNodeInputSchema,
  decisionInputOf,
} from "./inventionDecideRequest.js";
import type { InventionLedger } from "./inventionLedger.js";
import { startInvention } from "./inventionUnderstanding.js";

const BASE = "a".repeat(40);
const sources = [{ basis: "observed" as const, reference: "r" }];
const knowledge = { what_it_is: "a", what_it_does: "b", sources };
const parseDecision = (decision: unknown) => {
  const parsed = decideInventionNodeInputSchema.safeParse({
    workspace: "/tmp/ws",
    node_id: "1",
    decision,
  });
  if (!parsed.success) throw new Error(parsed.error.message);
  return parsed.data.decision;
};
const file = (path: string) => ({ path, sha256: "b".repeat(64), loc: 10 });
const outcome = {
  passed: true,
  files: [file("a.ts")],
  test_files: [file("a.test.ts")],
  test_command: ["npm", "test"],
  exit_code: 0,
  duration_ms: 3,
};
const buildable = {
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 20,
};
type Recorded = Exclude<InventionEvent["command"], { kind: "start" }>;
const commands: Recorded[] = [
  { kind: "record_knowledge", node_id: "1", knowledge },
  {
    kind: "decide",
    node_id: "1",
    decision: parseDecision({
      kind: "split",
      glue: "g",
      children: [
        { title: "Left", goal: "l" },
        { title: "Right", goal: "r" },
      ],
    }),
  },
  { kind: "record_knowledge", node_id: "1.1", knowledge },
  { kind: "decide", node_id: "1.1", decision: parseDecision(buildable) },
  { kind: "record_knowledge", node_id: "1.2", knowledge },
  { kind: "decide", node_id: "1.2", decision: parseDecision(buildable) },
  { kind: "record_build", node_id: "1.1", outcome },
  {
    kind: "decide",
    node_id: "1",
    decision: parseDecision({
      kind: "regroup",
      title: "Merged",
      goal: "m",
      glue: "g2",
      what_it_is: "a",
      what_it_does: "b",
      sources,
      second: { title: "Other", goal: "o" },
    }),
  },
];
const startEvent = (extra: object = {}): InventionEvent => ({
  revision: 1,
  at: "2026-01-01T00:00:00.000Z",
  operation: "start",
  command: { kind: "start", name: "n", goal: "g", ...extra },
});
const recorded = (): InventionEvent[] => [
  startEvent({ base_commit: BASE }),
  ...commands.map((command, index) => ({
    revision: index + 2,
    at: "2026-01-01T00:00:01.000Z",
    operation: command.kind,
    command,
  })),
];
const domainOf = (command: Recorded): InventionCommand =>
  command.kind === "decide"
    ? { ...command, decision: decisionInputOf(command.decision) }
    : command;
const direct = (): InventionLedger => {
  let ledger: InventionLedger = {
    ...startInvention("n", "g"),
    base_commit: BASE,
  };
  for (const command of commands.map(domainOf)) {
    const next = applyInventionCommand(ledger, command);
    if (!next.ok) throw new Error(next.error.message);
    ledger = next.value;
  }
  return ledger;
};

describe("replayInventionEvents", () => {
  it("reproduces the ledger exactly, including a regroup", () => {
    const replayed = replayInventionEvents(recorded());
    expect(replayed).toEqual({ ok: true, value: direct() });
  });

  it("replays a logged swap to the same ledger", () => {
    const swapLog: Recorded[] = [
      commands[0] as Recorded,
      commands[1] as Recorded,
      {
        kind: "decide",
        node_id: "1.1",
        decision: parseDecision({ kind: "swap", with: "1.2" }),
      },
    ];
    const events = [
      startEvent({ base_commit: BASE }),
      ...swapLog.map((command, index) => ({
        revision: index + 2,
        at: "2026-01-01T00:00:01.000Z",
        operation: command.kind,
        command,
      })),
    ];
    let expected: InventionLedger = {
      ...startInvention("n", "g"),
      base_commit: BASE,
    };
    for (const command of swapLog.map(domainOf)) {
      const next = applyInventionCommand(expected, command);
      if (!next.ok) throw new Error(next.error.message);
      expected = next.value;
    }
    expect(expected.nodes["1.1"]?.title).toBe("Right");
    expect(replayInventionEvents(events)).toEqual({
      ok: true,
      value: expected,
    });
  });

  it("replays a logged integration decision to the same ledger", () => {
    const log: Recorded[] = [
      commands[0] as Recorded,
      commands[1] as Recorded,
      {
        kind: "decide",
        node_id: "1",
        decision: parseDecision({ kind: "integration", integration: "none" }),
      },
    ];
    const events = [
      startEvent({ base_commit: BASE }),
      ...log.map((command, index) => ({
        revision: index + 2,
        at: "2026-01-01T00:00:01.000Z",
        operation: command.kind,
        command,
      })),
    ];
    const replayed = replayInventionEvents(events);
    expect(replayed.ok && replayed.value.nodes["1"]?.decision).toEqual({
      kind: "split",
      glue: "g",
      integration: "none",
    });
  });

  it("survives a JSON round trip of the log", () => {
    const lines = recorded().map((event) =>
      inventionEventSchema.parse(JSON.parse(JSON.stringify(event))),
    );
    expect(replayInventionEvents(lines)).toEqual({ ok: true, value: direct() });
  });

  it("starts without base_commit when none is given", () => {
    const replayed = replayInventionEvents([startEvent()]);
    expect(replayed).toEqual({ ok: true, value: startInvention("n", "g") });
  });

  it("refuses a gap in revisions, naming the event", () => {
    const events = recorded().filter((_, index) => index !== 2);
    const replayed = replayInventionEvents(events);
    expect(replayed.ok).toBe(false);
    if (!replayed.ok) expect(replayed.error).toContain("revision 4");
  });

  it("refuses a first event other than start", () => {
    const replayed = replayInventionEvents(recorded().slice(1));
    expect(replayed.ok).toBe(false);
    if (!replayed.ok) expect(replayed.error).toContain("revision 2");
  });

  it("refuses an empty log", () => {
    expect(replayInventionEvents([]).ok).toBe(false);
  });

  it("names the event whose command the model refuses", () => {
    const bad: InventionEvent = {
      revision: 2,
      at: "2026-01-01T00:00:00.000Z",
      operation: "record_knowledge",
      command: { kind: "record_knowledge", node_id: "9", knowledge },
    };
    const replayed = replayInventionEvents([startEvent(), bad]);
    expect(replayed.ok).toBe(false);
    if (!replayed.ok) expect(replayed.error).toContain("revision 2");
  });
});

describe("insert events", () => {
  it("replays a logged insert to the same ledger", () => {
    const log: Recorded[] = [
      ...commands.slice(0, 6),
      {
        kind: "insert",
        anchor: "1.1",
        side: "after",
        title: "Extra",
        goal: "e",
      },
      {
        kind: "insert",
        anchor: "1.2",
        side: "before",
        title: "More",
        goal: "m",
      },
    ];
    const events = [
      startEvent({ base_commit: BASE }),
      ...log.map((command, index) => ({
        revision: index + 2,
        at: "2026-01-01T00:00:01.000Z",
        operation: command.kind,
        command: inventionEventSchema.shape.command.parse(
          JSON.parse(JSON.stringify(command)),
        ),
      })),
    ];
    let expected: InventionLedger = {
      ...startInvention("n", "g"),
      base_commit: BASE,
    };
    for (const command of log.map(domainOf)) {
      const next = applyInventionCommand(expected, command);
      if (!next.ok) throw new Error(next.error.message);
      expected = next.value;
    }
    expect(expected.nodes["1.1.2"]?.title).toBe("Extra");
    expect(expected.nodes["1.2.1"]?.title).toBe("More");
    expect(replayInventionEvents(events)).toEqual({
      ok: true,
      value: expected,
    });
  });

  it("refuses an insert event on a bad side or an empty title", () => {
    const command = {
      kind: "insert",
      anchor: "1.1",
      side: "after",
      title: "T",
      goal: "g",
    };
    const parse = (over: object) =>
      inventionEventSchema.safeParse({
        revision: 2,
        at: "2026-01-01T00:00:00.000Z",
        operation: "insert",
        command: { ...command, ...over },
      }).success;
    expect(parse({})).toBe(true);
    expect(parse({ side: "beside" })).toBe(false);
    expect(parse({ title: " " })).toBe(false);
    expect(parse({ anchor: "2" })).toBe(false);
  });
});

describe("inventionEventSchema", () => {
  it("rejects bad revisions, times, kinds and extra keys", () => {
    const good = startEvent();
    expect(inventionEventSchema.safeParse(good).success).toBe(true);
    for (const bad of [
      { ...good, revision: 0 },
      { ...good, at: "yesterday" },
      { ...good, extra: 1 },
      { ...good, command: { kind: "nope" } },
      {
        ...good,
        command: { kind: "start", name: "n", goal: "g", base_commit: "x" },
      },
    ]) {
      expect(inventionEventSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("inventionEventSchema boundaries", () => {
  const buildEvent = (over: object = {}, outcomeOver: object = {}) => ({
    revision: 2,
    at: "2026-01-01T00:00:00.000Z",
    operation: "record_build",
    command: {
      kind: "record_build",
      node_id: "1.1",
      outcome: { ...outcome, ...outcomeOver },
    },
    ...over,
  });
  const accepts = (event: unknown) =>
    inventionEventSchema.safeParse(event).success;

  it("accepts exactly 64 build files and refuses 65", () => {
    const files = (n: number) =>
      Array.from({ length: n }, (_, i) => file(`f${i}.ts`));
    expect(accepts(buildEvent({}, { files: files(64) }))).toBe(true);
    expect(accepts(buildEvent({}, { files: files(65) }))).toBe(false);
  });

  it("accepts the ledger's 2048 test command words and refuses 2049", () => {
    const words = (n: number) => Array.from({ length: n }, () => "w");
    expect(accepts(buildEvent({}, { test_command: words(2048) }))).toBe(true);
    expect(accepts(buildEvent({}, { test_command: words(2049) }))).toBe(false);
  });

  it("accepts a start name of exactly 200 characters and refuses 201", () => {
    expect(accepts(startEvent({ name: "n".repeat(200) }))).toBe(true);
    expect(accepts(startEvent({ name: "n".repeat(201) }))).toBe(false);
  });

  it("accepts timestamps with a UTC offset", () => {
    expect(accepts({ ...startEvent(), at: "2026-01-01T00:00:00+02:00" })).toBe(
      true,
    );
  });
});

describe("build outcomes log every field the ledger records", () => {
  it("accepts reused_from, mounted_from and more than 64 test files", () => {
    const many = Array.from({ length: 100 }, (_, i) => file(`t${i}.test.ts`));
    const event = {
      revision: 9,
      at: "2026-11-15T00:00:00.000Z",
      operation: "submit_invention_build",
      command: {
        kind: "record_build",
        node_id: "1.1",
        outcome: {
          ...outcome,
          test_files: many,
          test_command: ["npm", "test", ...many.map((f) => f.path)],
          reused_from: "a".repeat(64),
          mounted_from: { workspace: "/other", node_id: "1.2" },
        },
      },
    };
    const parsed = inventionEventSchema.safeParse(event);
    expect(parsed.success).toBe(true);
  });
});

describe("command schemas added in v3 to v5", () => {
  it("parses a build outcome carrying an interface digest and a mutation score", () => {
    const event = {
      revision: 9,
      at: "2026-11-15T00:00:00.000Z",
      operation: "submit_invention_build",
      command: {
        kind: "record_build",
        node_id: "1.1",
        outcome: {
          ...outcome,
          interface_digest: "c".repeat(64),
          mutation: { mutants: 4, killed: 3 },
        },
      },
    };
    const parsed = inventionEventSchema.safeParse(event);
    expect(parsed.success).toBe(true);
    expect(
      inventionEventSchema.safeParse({
        ...event,
        command: {
          ...event.command,
          outcome: {
            ...event.command.outcome,
            mutation: { mutants: 1, killed: 2 },
          },
        },
      }).success,
    ).toBe(false);
  });

  it("parses a depend command and refuses one without a target", () => {
    const event = {
      revision: 9,
      at: "2026-11-15T00:00:00.000Z",
      operation: "extend_invention_tree",
      command: { kind: "depend", node_id: "1.2", on: "1.1" },
    };
    expect(inventionEventSchema.safeParse(event).success).toBe(true);
    expect(
      inventionEventSchema.safeParse({
        ...event,
        command: { kind: "depend", node_id: "1.2" },
      }).success,
    ).toBe(false);
  });

  it("parses an insert with or without integration, which keeps old logs replayable", () => {
    const base = {
      revision: 9,
      at: "2026-11-15T00:00:00.000Z",
      operation: "extend_invention_tree",
    };
    const insert = {
      kind: "insert",
      anchor: "1.1",
      side: "after",
      title: "New",
      goal: "g",
    };
    expect(
      inventionEventSchema.safeParse({ ...base, command: insert }).success,
    ).toBe(true);
    expect(
      inventionEventSchema.safeParse({
        ...base,
        command: { ...insert, integration: "none" },
      }).success,
    ).toBe(true);
  });
});
