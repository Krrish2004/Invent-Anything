import { describe, expect, it } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { HardenedLeaf } from "../../domain/invention/inventionHardenRounds.js";
import { err } from "../../domain/result.js";
import {
  harden,
  hardenFake,
  round,
  stillWeak,
  surveyed,
} from "./InventionHardenWorkflow.fixture.js";

// The stops of hardenInWorkspace other than `dry` and `no_progress`, which are in
// InventionHardenWorkflow.test.ts: the round limit, the budget, a builder that cannot start, and a
// cancelled run.

const SPEND = { usd: 1.5, runs: 1, input_tokens: 10, output_tokens: 20 };

describe("hardenInWorkspace stops", () => {
  it("ends at max_rounds with the weak leaf untouched", async () => {
    const fake = hardenFake([{ "1.1": 1 }]);
    const result = await harden(fake, { max_rounds: 1 });
    expect(result.harden.rounds).toEqual([round(1, ["1.1"], ["1.1"])]);
    expect(result.harden.stopped).toBe("round_limit");
    expect(fake.ports.strengthen).not.toHaveBeenCalled();
    expect(result.limitations).toEqual([
      "The 1 round(s) ran out before two rounds in a row found no weak leaf.",
      stillWeak("1.1"),
    ]);
  });

  it("starts no builder run once the spend reached max_usd, and ends with budget", async () => {
    const fake = hardenFake([
      { "1.1": 1, "1.2": 1 },
      { "1.1": 4 },
      { "1.1": 4, "1.2": 1 },
    ]);
    const paid = { node_id: "1.1", attempts: 1, strengthened: true };
    fake.ports.strengthen.mockResolvedValueOnce({ ...paid, spend: SPEND });
    const result = await harden(fake, { max_usd: 1 });
    expect(result.harden.rounds).toEqual([
      round(1, ["1.1", "1.2"], ["1.1", "1.2"], ["1.1"]),
      round(2, ["1.1"]),
      round(3, ["1.1", "1.2"], ["1.2"]),
    ]);
    expect(result.harden.stopped).toBe("budget");
    expect(fake.ports.strengthen).toHaveBeenCalledTimes(1);
    expect(result.spend).toEqual(SPEND);
    expect(result.limitations).toEqual([
      "The builder spend reached max_usd, so IA stopped strengthening.",
      stillWeak("1.2"),
    ]);
  });

  it("ends with not_started after a builder that could not start", async () => {
    const fake = hardenFake([{ "1.1": 1, "1.2": 1 }]);
    const stalled: HardenedLeaf = {
      node_id: "1.1",
      attempts: 0,
      strengthened: false,
      not_started: true,
      reason: "The builder could not start: spawn builder ENOENT",
    };
    fake.ports.strengthen.mockResolvedValueOnce(stalled);
    const result = await harden(fake);
    expect(result.harden).toMatchObject({
      rounds: [round(1, ["1.1", "1.2"], ["1.1", "1.2"])],
      stopped: "not_started",
      leaves: [stalled],
    });
    expect(fake.ports.strengthen).toHaveBeenCalledTimes(1);
    expect(result.limitations).toEqual([
      "The builder could not start, so IA stopped; fix it and rerun.",
      stillWeak("1.1"),
      stillWeak("1.2"),
    ]);
  });
});

describe("hardenInWorkspace when the run is cancelled", () => {
  it("ends as cancelled before the first survey when the signal is aborted", async () => {
    const fake = hardenFake([{ "1.1": 1 }]);
    const controller = new AbortController();
    controller.abort();
    const result = await harden(fake, {}, controller.signal);
    expect(result.harden).toEqual({
      rounds: [],
      stopped: "cancelled",
      survivors: [],
      leaves: [],
    });
    expect(fake.ports.survey).not.toHaveBeenCalled();
    expect(result.limitations).toEqual(["The run was cancelled."]);
  });

  it("ends as cancelled, with what it did, when a survey is cut short", async () => {
    const fake = hardenFake([]);
    const controller = new AbortController();
    let looks = 0;
    // The first survey finds the weak leaf; the follow-up survey is cancelled.
    fake.ports.survey.mockImplementation(async () => {
      looks += 1;
      if (looks === 1) return surveyed({ "1.1": 1 });
      controller.abort();
      return err(new AnalysisInputError("survey", { userMessage: "cut" }));
    });
    const result = await harden(fake, {}, controller.signal);
    expect(result.harden).toMatchObject({
      rounds: [round(1, ["1.1"], ["1.1"], ["1.1"])],
      stopped: "cancelled",
      leaves: [{ node_id: "1.1", attempts: 1, strengthened: true }],
    });
    expect(result.limitations).toEqual(["The run was cancelled."]);
  });

  it("ends as cancelled when the run is cancelled while a leaf is strengthened", async () => {
    const fake = hardenFake([{ "1.1": 1, "1.2": 1 }]);
    const controller = new AbortController();
    const cut: HardenedLeaf = {
      node_id: "1.1",
      attempts: 0,
      strengthened: false,
      reason: "The run was cancelled.",
    };
    fake.ports.strengthen.mockImplementationOnce(async () => {
      controller.abort();
      return cut;
    });
    const result = await harden(fake, {}, controller.signal);
    expect(result.harden).toMatchObject({
      rounds: [round(1, ["1.1", "1.2"], ["1.1", "1.2"])],
      stopped: "cancelled",
      leaves: [cut],
    });
    expect(fake.ports.strengthen).toHaveBeenCalledTimes(1);
    expect(fake.ports.rebuild).not.toHaveBeenCalled();
  });
});
