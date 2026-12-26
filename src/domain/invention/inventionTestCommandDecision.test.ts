import { describe, expect, it } from "vitest";
import {
  decideInventionNodeInputSchema,
  decisionInputOf,
} from "./inventionDecideRequest.js";
import {
  inventionEventSchema,
  replayInventionEvents,
} from "./inventionEvents.js";
import type { InventionEvent } from "./inventionEvents.js";
import * as L from "./inventionLedger.js";
import type { InventionLedger } from "./inventionLedger.js";
import { applyInventionCommand } from "./inventionMethod.js";
import { startInvention } from "./inventionUnderstanding.js";

const sources = [{ basis: "observed" as const, reference: "r" }];
const knowledge = { what_it_is: "a", what_it_does: "b", sources };
const bootTest = ["qemu-system-x86_64", "-kernel", "build/kernel.bin"];
const serverTest = ["node", "scripts/probe-server.mjs"];
const parse = (decision: unknown) =>
  decideInventionNodeInputSchema.safeParse({
    workspace: "/tmp/ws",
    node_id: "1",
    decision,
  });
const decide = (node_id: string, decision: unknown) => {
  const parsed = parse(decision);
  if (!parsed.success) throw new Error(parsed.error.message);
  return { kind: "decide" as const, node_id, decision: parsed.data.decision };
};
const buildable = {
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 20,
};
const commands = [
  { kind: "record_knowledge" as const, node_id: "1", knowledge },
  decide("1", {
    kind: "split",
    glue: "g",
    integration: "tests",
    test_command: bootTest,
    children: [
      { title: "Left", goal: "l" },
      { title: "Right", goal: "r" },
    ],
  }),
  { kind: "record_knowledge" as const, node_id: "1.1", knowledge },
  decide("1.1", { ...buildable, test_command: serverTest }),
  { kind: "record_knowledge" as const, node_id: "1.2", knowledge },
  decide("1.2", buildable),
];

describe("test_command on decide", () => {
  it("is accepted on buildable and split and refused when empty", () => {
    expect(parse({ ...buildable, test_command: serverTest }).success).toBe(
      true,
    );
    expect(parse({ ...buildable, test_command: [] }).success).toBe(false);
    expect(parse({ ...buildable, test_command: [""] }).success).toBe(false);
    expect(
      parse({ ...buildable, test_command: Array(65).fill("a") }).success,
    ).toBe(false);
    expect(
      parse({
        kind: "blocked",
        constraint: "c",
        test_command: ["a"],
      }).success,
    ).toBe(false);
  });

  it("refuses node --test on a directory for buildable and split", () => {
    const dir = ["node", "--test", "test/"];
    const refused = parse({ ...buildable, test_command: dir });
    expect(refused.success).toBe(false);
    expect(refused.error?.issues[0]?.message).toContain("on a directory");
    expect(
      parse({ ...buildable, test_command: ["node", "--test"] }).success,
    ).toBe(true);
    expect(
      parse({
        kind: "split",
        glue: "g",
        integration: "tests",
        test_command: dir,
        children: [
          { title: "Left", goal: "l" },
          { title: "Right", goal: "r" },
        ],
      }).success,
    ).toBe(false);
  });

  it("refuses a whole-command or test-file program for buildable and split", () => {
    const bad = [["npm test -- test/cli.test.js"], ["test/count.test.js"]];
    const split = (test_command: string[]) => ({
      kind: "split",
      glue: "g",
      integration: "tests",
      test_command,
      children: [
        { title: "Left", goal: "l" },
        { title: "Right", goal: "r" },
      ],
    });
    for (const command of bad) {
      expect(parse({ ...buildable, test_command: command }).success).toBe(
        false,
      );
      expect(parse(split(command)).success).toBe(false);
    }
    const refused = parse({ ...buildable, test_command: bad[0] });
    expect(refused.error?.issues[0]?.message).toContain(
      "holds a whole command",
    );
    for (const ok of [
      ["node", "--test", "test/a.test.js"],
      ["npm", "test", "--", "test/a.test.js"],
      ["python", "-m", "pytest", "tests/test_a.py"],
      ["./run-tests.sh"],
    ]) {
      expect(parse({ ...buildable, test_command: ok }).success).toBe(true);
      expect(parse(split(ok)).success).toBe(true);
    }
  });

  it("still parses stored ledger decisions that hold such commands", () => {
    for (const test_command of [
      ["npm test -- test/cli.test.js"],
      ["test/count.test.js"],
    ]) {
      expect(
        L.inventionDecisionSchema.safeParse({
          ...buildable,
          depends_on: [],
          test_command,
        }).success,
      ).toBe(true);
    }
  });

  it("still parses a stored ledger decision that holds node --test test/", () => {
    const stored = L.inventionDecisionSchema.safeParse({
      ...buildable,
      depends_on: [],
      test_command: ["node", "--test", "test/"],
    });
    expect(stored.success).toBe(true);
  });

  it("is carried into the ledger and replays to the same ledger", () => {
    let ledger: InventionLedger = startInvention("n", "g");
    const events: InventionEvent[] = [
      {
        revision: 1,
        at: "2026-01-01T00:00:00.000Z",
        operation: "start",
        command: { kind: "start", name: "n", goal: "g" },
      },
    ];
    for (const command of commands) {
      const domain =
        command.kind === "decide"
          ? { ...command, decision: decisionInputOf(command.decision) }
          : command;
      const next = applyInventionCommand(ledger, domain);
      if (!next.ok) throw new Error(next.error.message);
      ledger = next.value;
      events.push({
        revision: ledger.revision,
        at: "2026-01-01T00:00:01.000Z",
        operation: command.kind,
        command,
      });
    }
    expect(ledger.nodes["1"]?.decision).toMatchObject({
      test_command: bootTest,
    });
    expect(ledger.nodes["1.1"]?.decision).toMatchObject({
      test_command: serverTest,
    });
    expect(ledger.nodes["1.2"]?.decision).not.toHaveProperty("test_command");
    const logged = events.map((event) =>
      inventionEventSchema.parse(JSON.parse(JSON.stringify(event))),
    );
    expect(replayInventionEvents(logged)).toEqual({ ok: true, value: ledger });
  });
});
