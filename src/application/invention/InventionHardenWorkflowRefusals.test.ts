import { describe, expect, it } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { HardenedLeaf } from "../../domain/invention/inventionHardenRounds.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import { err, ok } from "../../domain/result.js";
import {
  LEDGER,
  harden,
  hardenFake,
  hardenRequest,
  surveyed,
} from "./InventionHardenWorkflow.fixture.js";
import { hardenInWorkspace } from "./InventionHardenWorkflow.js";

// The refusals and the errors of hardenInWorkspace, and what its result reports beside the rounds:
// the progress events and the limitation lines. The loop itself is in InventionHardenWorkflow.test.ts.

type Over = Parameters<typeof hardenFake>[1];

const FAILED: HardenedLeaf = {
  node_id: "1.1",
  attempts: 2,
  strengthened: false,
  reason: "The builder changed no test file.",
};
const WAITING = "1 node(s) still wait for a rebuild; call reverify_invention.";
const GLUE_FAILED = "Node 1's rebuild ran and its tests failed.";

/** The error of a call that must be refused before its first survey. */
const refusal = async (over: Over) => {
  const fake = hardenFake([{ "1.1": 1 }], over);
  const result = await hardenInWorkspace(
    fake.context,
    hardenRequest(),
    undefined,
    fake.ports,
  );
  expect(fake.ports.survey).not.toHaveBeenCalled();
  if (result.ok) throw new Error("The call was not refused.");
  return result.error;
};

describe("hardenInWorkspace refusals", () => {
  it("refuses a workspace with no builder, a store without briefs and a probe without snapshots", async () => {
    const cases: [Over, string][] = [
      [
        { store: { readConfig: async () => ok({}) } },
        "Declare builder in .ia/config.json to harden tests.",
      ],
      [
        { store: { readConfig: undefined } },
        "Declare builder in .ia/config.json to harden tests.",
      ],
      [{ store: { writeBrief: undefined } }, "This store cannot write briefs."],
      [
        { probe: { snapshotFiles: undefined } },
        "This server cannot protect source files: the probe lacks snapshotFiles.",
      ],
    ];
    for (const [over, message] of cases) {
      const error = await refusal(over);
      expect(error).toBeInstanceOf(AnalysisInputError);
      expect((error as AnalysisInputError).conformsToInputContract).toBe(true);
      expect(error.userMessage).toBe(message);
    }
  });

  it("returns the error of the builder command and of the config read as they are", async () => {
    const preset = {
      preset: "claude",
      concurrency: 1,
      timeout_ms: 1000,
      attempts: 1,
    };
    const unexpandable = await refusal({
      store: { readConfig: async () => ok({ builder: preset }) },
    });
    expect(unexpandable.userMessage).toBe(
      'This probe cannot expand the builder preset "claude".',
    );
    const failure = new AnalysisInputError("read", { userMessage: "gone" });
    const unreadable = await refusal({
      store: { readConfig: async () => err(failure) },
    });
    expect(unreadable).toBe(failure);
  });

  it("returns a survey error as it is", async () => {
    const fake = hardenFake([]);
    const failure = new AnalysisInputError("survey_invention_tests", {
      userMessage: "Node 1.2.2 does not exist.",
    });
    fake.ports.survey.mockResolvedValueOnce(err(failure));
    const result = await hardenInWorkspace(
      fake.context,
      hardenRequest({ node_ids: ["1.2.2"] }),
      undefined,
      fake.ports,
    );
    expect(result).toEqual(err(failure));
    expect(!result.ok && result.error).toBe(failure);
    expect(fake.ports.strengthen).not.toHaveBeenCalled();
  });
});

describe("hardenInWorkspace reports", () => {
  it("emits an event per round and two per strengthening", async () => {
    const fake = hardenFake([
      { "1.1": 1, "1.2": 1 },
      { "1.1": 4, "1.2": 4 },
    ]);
    fake.ports.strengthen.mockResolvedValueOnce(FAILED);
    const result = await harden(fake);
    expect(result.harden.stopped).toBe("dry");
    expect(
      fake.events.map((e) => [e.event, e.done, e.total, e.node_id]),
    ).toEqual([
      ["round", 0, 4, undefined],
      ["strengthening", 0, 2, "1.1"],
      ["failed", 1, 2, "1.1"],
      ["strengthening", 1, 2, "1.2"],
      ["strengthened", 2, 2, "1.2"],
      ["round", 1, 4, undefined],
      ["round", 2, 4, undefined],
    ]);
    const operations = new Set(fake.events.map((e) => e.operation));
    expect([...operations]).toEqual(["harden_invention"]);
  });

  it("keeps the rebuild's lines and the limitations of the surveys since the last whole look", async () => {
    const fake = hardenFake([]);
    const { survey, rebuild } = fake.ports;
    survey
      .mockResolvedValueOnce(surveyed({ "1.1": 1, "1.2": 4 }, ["whole look"]))
      .mockResolvedValueOnce(surveyed({ "1.1": 4 }, ["follow-up look"]));
    rebuild.mockResolvedValueOnce(
      ok({
        ...projectInvention(LEDGER),
        rebuilt: [{ node_id: "1", passed: false }],
        remaining: ["1"],
        limitations: [GLUE_FAILED],
      }),
    );
    const result = await harden(fake, { max_rounds: 2 });
    expect(result.harden.stopped).toBe("round_limit");
    expect(result.limitations).toEqual([
      "The 2 round(s) ran out before two rounds in a row found no weak leaf.",
      GLUE_FAILED,
      WAITING,
      "whole look",
      "follow-up look",
    ]);
  });

  it("drops the limitations of earlier surveys after a look at the whole selection", async () => {
    const fake = hardenFake([]);
    fake.ports.survey
      .mockResolvedValueOnce(surveyed({ "1.1": 4 }, ["first look"]))
      .mockResolvedValueOnce(surveyed({ "1.1": 4 }, ["second look"]));
    const result = await harden(fake);
    expect(result.harden.stopped).toBe("dry");
    expect(result.limitations).toEqual(["second look"]);
  });

  it("leaves a named node whose rebuild failed out of the later looks", async () => {
    const fake = hardenFake([{ "1.1": 1, "1.2": 1 }, { "1.2": 4 }]);
    const { survey, rebuild } = fake.ports;
    const failed = "Node 1.1's rebuild ran and its tests failed.";
    rebuild.mockResolvedValueOnce(
      ok({
        ...projectInvention(LEDGER),
        rebuilt: [{ node_id: "1.1", passed: false }],
        remaining: [],
        limitations: [failed],
      }),
    );
    const result = await harden(fake, { node_ids: ["1.1", "1.2"] });
    expect(survey.mock.calls.map((call) => call[1].node_ids)).toEqual([
      ["1.1", "1.2"],
      ["1.2"],
      ["1.2"],
    ]);
    expect(result.harden.stopped).toBe("dry");
    expect(result.limitations).toEqual([failed]);
  });
});
