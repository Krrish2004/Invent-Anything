import { describe, expect, it } from "vitest";

import type { InventionClaim } from "./inventionClaims.js";
import { inventionRunRowSchema } from "./inventionRunJournal.js";
import {
  activeRunOf,
  activeRunSchema,
  agentOwner,
  claimsOfDeadOwners,
  heldLeafNotes,
  interruptedRow,
  INVENTION_STOPPED,
  ownerAgent,
  ownersOfClaims,
  processOwnerSchema,
  recoveryNote,
  runSubjectOf,
  type ActiveRun,
} from "./inventionRunOwners.js";

const AT = "2026-11-27T10:00:00.000Z";
const UNTIL = "2026-11-27T10:30:00.000Z";
const RUN_ID = "0b0e4a52-3f0c-4c56-9d53-0f3c1f2a7b11";
const OWNER = { pid: 4321, started: "987654" };
const BRIEFS = "/work/space/.ia/briefs";
const claim = (node_id: string, agent: string): InventionClaim => ({
  node_id,
  agent,
  claimed_at: AT,
  expires_at: UNTIL,
});
const run = (patch: Partial<ActiveRun> = {}): ActiveRun => ({
  run_id: RUN_ID,
  kind: "builder",
  node_id: "1.2",
  command: ["node", "builder.mjs"],
  owner: OWNER,
  started_at: AT,
  ...patch,
});

describe("ownerAgent and agentOwner", () => {
  it("names a slot of an owner and reads the owner back", () => {
    expect(ownerAgent(OWNER, 2)).toBe("ia-dispatch-4321-987654-2");
    expect(agentOwner(ownerAgent(OWNER, 2))).toEqual(OWNER);
    expect(agentOwner(ownerAgent(OWNER, 117))).toEqual(OWNER);
  });

  it("writes an unknown start time as 0 and reads it back as unknown", () => {
    const unknown = { pid: 7, started: "" };
    expect(ownerAgent(unknown, 1)).toBe("ia-dispatch-7-0-1");
    expect(agentOwner("ia-dispatch-7-0-1")).toEqual(unknown);
    expect(ownerAgent({ pid: 7, started: "soon" }, 1)).toBe(
      "ia-dispatch-7-0-1",
    );
  });

  it.each([
    "ia-dispatch-1",
    "ia-dispatch-1-2",
    "ia-dispatch-0-5-1",
    "ia-dispatch-4321-987654-x",
    "x-ia-dispatch-4321-987654-2",
    "Krrish",
    "",
  ])("finds no owner in %j", (agent) => {
    expect(agentOwner(agent)).toBeUndefined();
  });

  it("makes names the owner schema and a claim accept", () => {
    const owner = agentOwner(ownerAgent(OWNER, 3));
    expect(processOwnerSchema.safeParse(owner).success).toBe(true);
    expect(processOwnerSchema.safeParse({ pid: 0, started: "" }).success).toBe(
      false,
    );
    const widest = { pid: 4_194_304, started: "9".repeat(32) };
    expect(ownerAgent(widest, 500).length).toBeLessThanOrEqual(200);
  });
});

describe("runSubjectOf", () => {
  it.each([
    { brief: "plan-1.2", subject: { kind: "planner", node_id: "1.2" } },
    { brief: "1", subject: { kind: "builder", node_id: "1" } },
    { brief: "1.2.1", subject: { kind: "builder", node_id: "1.2.1" } },
    {
      brief: "review-1.2-contract",
      subject: { kind: "reviewer", node_id: "1.2" },
    },
    { brief: "refute-1.1", subject: { kind: "reviewer", node_id: "1.1" } },
    { brief: "panel-1-3", subject: { kind: "reviewer", node_id: "1" } },
    { brief: "judge-1.1", subject: { kind: "reviewer", node_id: "1.1" } },
    { brief: "critic", subject: { kind: "reviewer" } },
    { brief: "review-all", subject: { kind: "reviewer" } },
  ])("reads the run of %j", ({ brief, subject }) => {
    const command = ["claude", "-p", `${BRIEFS}/${brief}.md`];
    expect(runSubjectOf(command)).toEqual(subject);
  });

  it("reads a relative brief path and a Windows one", () => {
    expect(runSubjectOf([".ia/briefs/1.1.md"])).toEqual({
      kind: "builder",
      node_id: "1.1",
    });
    expect(runSubjectOf(["C:\\work\\.ia\\briefs\\plan-1.md"])).toEqual({
      kind: "planner",
      node_id: "1",
    });
  });

  it.each([
    { command: ["npm", "test"] },
    { command: [] },
    { command: [`${BRIEFS}/1.2.md`, "--verbose"] },
    { command: [`${BRIEFS}/plan-x.md`] },
    { command: [`${BRIEFS}/notes.md`] },
    { command: [`${BRIEFS}/3.md`] },
    { command: ["/work/space/briefs/1.md"] },
    { command: [`${BRIEFS}/1.txt`] },
  ])("calls %j a test", ({ command }) => {
    expect(runSubjectOf(command)).toEqual({ kind: "test" });
  });
});

describe("activeRunOf", () => {
  it("records the subject, the owner and the start of a builder run", () => {
    const command = ["node", "builder.mjs", `${BRIEFS}/1.2.md`];
    const made = activeRunOf(RUN_ID, command, OWNER, AT);
    expect(made).toEqual(run({ command }));
    expect(activeRunSchema.parse(made)).toEqual(made);
  });

  it("leaves the node out of a test run", () => {
    const made = activeRunOf(RUN_ID, ["make", "test"], OWNER, AT);
    expect(made).toEqual({
      run_id: RUN_ID,
      kind: "test",
      command: ["make", "test"],
      owner: OWNER,
      started_at: AT,
    });
    expect("node_id" in made).toBe(false);
  });

  it("keeps the first 8 words, each cut to 200 characters, and still reads the brief", () => {
    const words = Array.from({ length: 12 }, (_, index) => `w${index}`);
    const command = ["x".repeat(450), ...words, `${BRIEFS}/plan-1.md`];
    const made = activeRunOf(RUN_ID, command, OWNER, AT);
    expect(made.command).toEqual(["x".repeat(200), ...words.slice(0, 7)]);
    expect([made.kind, made.node_id]).toEqual(["planner", "1"]);
    expect(activeRunSchema.safeParse(made).success).toBe(true);
  });
});

describe("activeRunSchema", () => {
  it.each([
    { run_id: "abc" },
    { run_id: "../../etc/passwd" },
    { run_id: RUN_ID.toUpperCase() },
    { kind: "glue" },
    { node_id: "2" },
    { command: Array.from({ length: 9 }, () => "w") },
    { command: ["x".repeat(201)] },
    { owner: { pid: 1 } },
    { started_at: "yesterday" },
    { extra: true },
  ])("refuses %j", (patch) => {
    expect(activeRunSchema.safeParse({ ...run(), ...patch }).success).toBe(
      false,
    );
  });
});

describe("claims and their owners", () => {
  const mine = ownerAgent(OWNER, 1);
  const second = ownerAgent(OWNER, 2);
  const other = ownerAgent({ pid: 99, started: "" }, 1);
  const claims = [
    claim("1.1", mine),
    claim("1.2", "Krrish"),
    claim("1.3", other),
    claim("1.4", mine),
    claim("1.5", second),
    claim("1.6", "ia-dispatch-1"),
  ];

  it("lists each agent that names an owner once", () => {
    expect(ownersOfClaims(claims)).toEqual([
      { agent: mine, owner: OWNER },
      { agent: other, owner: { pid: 99, started: "" } },
      { agent: second, owner: OWNER },
    ]);
    expect(ownersOfClaims([])).toEqual([]);
  });

  it("drops the claims of dead agents and keeps the rest in order", () => {
    const { kept, dropped } = claimsOfDeadOwners(claims, new Set([mine]));
    expect(dropped.map((held) => held.node_id)).toEqual(["1.1", "1.4"]);
    expect(kept).toEqual([claims[1], claims[2], claims[4], claims[5]]);
    expect(claimsOfDeadOwners(claims, new Set()).kept).toEqual(claims);
  });

  it("names each held leaf, its holder and the end of the claim", () => {
    expect(heldLeafNotes(claims, ["1.1", "1.2", "1.9"])).toEqual([
      `Leaf 1.1 was not dispatched: ${mine} (the IA process 4321, which is running) holds its claim until ${UNTIL}.`,
      `Leaf 1.2 was not dispatched: Krrish holds its claim until ${UNTIL}.`,
    ]);
    expect(heldLeafNotes([], ["1.1"])).toEqual([]);
  });
});

describe("interruptedRow", () => {
  it("gives a planner or builder run a not-started row the journal accepts", () => {
    const reason =
      "interrupted: the IA process that started this run (pid 4321) ended while it was under way";
    for (const kind of ["planner", "builder"] as const) {
      const row = interruptedRow(run({ kind }), AT);
      expect(row).toEqual({
        at: AT,
        operation: "recover",
        kind,
        node_id: "1.2",
        attempts: 0,
        ok: false,
        not_started: true,
        reason,
      });
      expect(inventionRunRowSchema.safeParse(row).success).toBe(true);
    }
  });

  it("gives a reviewer run, a test run and a run without a node no row", () => {
    expect(interruptedRow(run({ kind: "reviewer" }), AT)).toBeUndefined();
    expect(interruptedRow(run({ kind: "test" }), AT)).toBeUndefined();
    const bare = activeRunOf(RUN_ID, ["node", "builder.mjs"], OWNER, AT);
    expect(interruptedRow({ ...bare, kind: "builder" }, AT)).toBeUndefined();
  });
});

describe("recoveryNote", () => {
  it("says nothing when nothing was found", () => {
    expect(recoveryNote({ runs: 0, ended: 0, claims: 0 })).toBeUndefined();
  });

  it("counts the runs, the ended processes and the dropped claims", () => {
    expect(recoveryNote({ runs: 2, ended: 3, claims: 1 })).toBe(
      "IA recovered from an interrupted call: 2 run(s) were under way, 3 process(es) were ended, 1 claim(s) of a dead process were dropped.",
    );
    expect(recoveryNote({ runs: 0, ended: 0, claims: 4 })).toContain(
      "4 claim(s) of a dead process were dropped",
    );
  });

  it("keeps the line a stopped call ends with", () => {
    expect(INVENTION_STOPPED).toBe(
      "Stopped: .ia/stop exists; remove it to go on.",
    );
  });
});
