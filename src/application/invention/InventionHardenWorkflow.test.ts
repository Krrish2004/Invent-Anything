import { describe, expect, it } from "vitest";
import type { HardenedLeaf } from "../../domain/invention/inventionHardenRounds.js";
import {
  BUILDER,
  WS,
  briefOf,
  harden,
  hardenFake,
  journalRow,
  round,
  stillWeak,
  survivorSites,
} from "./InventionHardenWorkflow.fixture.js";

// The rounds of hardenInWorkspace over fake ports. Its stops are in
// InventionHardenWorkflowStops.test.ts; its refusals, errors, progress events and limitation lines
// are in InventionHardenWorkflowRefusals.test.ts.

const FAILED: HardenedLeaf = {
  node_id: "1.1",
  attempts: 2,
  strengthened: false,
  reason: "The builder changed no test file.",
};

describe("hardenInWorkspace", () => {
  it("ends dry after two looks when no leaf is weak, the second from the journal", async () => {
    const fake = hardenFake([{ "1.1": 4, "1.2": 3 }]);
    const result = await harden(fake, { resume: false });
    expect(result.harden).toEqual({
      rounds: [round(1, ["1.1", "1.2"]), round(2, ["1.1", "1.2"])],
      stopped: "dry",
      survivors: [],
      leaves: [],
    });
    const { survey, strengthen, rebuild } = fake.ports;
    expect(survey.mock.calls.map((call) => call[1].resume)).toEqual([
      false,
      true,
    ]);
    expect(strengthen).not.toHaveBeenCalled();
    expect(rebuild).not.toHaveBeenCalled();
    expect(result.briefs).toEqual([]);
    expect(result).not.toHaveProperty("limitations");
    expect(result).not.toHaveProperty("spend");
    expect(result.name).toBe("Thing");
  });

  it("strengthens a weak leaf, looks at that leaf again and then at the whole selection", async () => {
    const fake = hardenFake([
      { "1.1": 1, "1.2": 4 },
      { "1.1": 4 },
      { "1.1": 4, "1.2": 4 },
    ]);
    const result = await harden(fake);
    expect(result.harden).toEqual({
      rounds: [
        round(1, ["1.1", "1.2"], ["1.1"], ["1.1"]),
        round(2, ["1.1"]),
        round(3, ["1.1", "1.2"]),
      ],
      stopped: "dry",
      survivors: [],
      leaves: [{ node_id: "1.1", attempts: 1, strengthened: true }],
    });
    const { survey, strengthen, rebuild } = fake.ports;
    expect(
      survey.mock.calls.map((call) => [call[1].node_ids, call[1].resume]),
    ).toEqual([
      [undefined, true],
      [["1.1"], true],
      [undefined, true],
    ]);
    expect(strengthen.mock.calls.map((call) => call[1])).toEqual([
      {
        workspace: WS,
        node_id: "1.1",
        brief: briefOf("1.1", 1),
        builder: BUILDER,
        command: ["builder"],
      },
    ]);
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild.mock.calls[0]?.[1]).toMatchObject({
      workspace: WS,
      keep_going: true,
      limit: 500,
    });
    expect(result.briefs).toEqual([]);
    expect(result).not.toHaveProperty("limitations");
  });

  it("reports a leaf it cannot strengthen with its brief and its journaled survivors", async () => {
    const fake = hardenFake([{ "1.1": 1, "1.2": 4 }]);
    fake.ports.strengthen.mockResolvedValueOnce(FAILED);
    fake.journal.push(journalRow("1.1", 1));
    const result = await harden(fake);
    expect(result.harden).toEqual({
      rounds: [round(1, ["1.1", "1.2"], ["1.1"])],
      stopped: "no_progress",
      survivors: survivorSites("1.1", 1).map((site) => ({
        node_id: "1.1",
        ...site,
      })),
      leaves: [FAILED],
    });
    expect(result.harden.survivors).toHaveLength(3);
    expect(result.briefs).toEqual([briefOf("1.1", 1)]);
    expect(result.limitations).toEqual([
      "A round strengthened no leaf, so IA stopped.",
      stillWeak("1.1"),
    ]);
    expect(fake.ports.rebuild).not.toHaveBeenCalled();
  });
});

describe("hardenInWorkspace and a leaf that a builder run cannot help", () => {
  it("does not hand a leaf whose strengthening failed to the builder again", async () => {
    const fake = hardenFake([
      { "1.1": 1, "1.2": 2 },
      { "1.2": 4 },
      { "1.1": 1, "1.2": 4 },
    ]);
    fake.ports.strengthen.mockResolvedValueOnce(FAILED);
    const result = await harden(fake);
    expect(result.harden.rounds).toEqual([
      round(1, ["1.1", "1.2"], ["1.1", "1.2"], ["1.2"]),
      round(2, ["1.2"]),
      round(3, ["1.1", "1.2"], ["1.1"]),
    ]);
    expect(result.harden.stopped).toBe("no_progress");
    const handed = fake.ports.strengthen.mock.calls.map(
      (call) => call[1].node_id,
    );
    expect(handed).toEqual(["1.1", "1.2"]);
    expect(result.briefs).toEqual([briefOf("1.1", 1)]);
  });

  it("does not strengthen a leaf again that came back weak with no more mutants killed", async () => {
    const same = hardenFake([{ "1.1": 1 }]);
    const stuck = await harden(same);
    expect(stuck.harden.rounds).toEqual([
      round(1, ["1.1"], ["1.1"], ["1.1"]),
      round(2, ["1.1"], ["1.1"]),
    ]);
    expect(stuck.harden.stopped).toBe("no_progress");
    expect(same.ports.strengthen).toHaveBeenCalledTimes(1);
    // One more mutant killed is progress, so the leaf gets one more run, and then no third.
    const better = hardenFake([{ "1.1": 1 }, { "1.1": 2 }]);
    const moved = await harden(better);
    expect(moved.harden.rounds).toEqual([
      round(1, ["1.1"], ["1.1"], ["1.1"]),
      round(2, ["1.1"], ["1.1"], ["1.1"]),
      round(3, ["1.1"], ["1.1"]),
    ]);
    expect(better.ports.strengthen).toHaveBeenCalledTimes(2);
    expect(better.ports.strengthen.mock.calls[1]?.[1].brief).toBe(
      briefOf("1.1", 2),
    );
  });
});
