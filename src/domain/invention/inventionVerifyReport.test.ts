import { describe, expect, it } from "vitest";
import { verificationOf } from "./inventionVerifyReport.js";

describe("verificationOf", () => {
  it("is ok with no problems when nothing changed and the replay matches", () => {
    expect(
      verificationOf({
        modified_nodes: [],
        replay: "match",
        verdict: "complete",
      }),
    ).toEqual({ ok: true, problems: [] });
  });

  it("reports each modified node in order", () => {
    expect(
      verificationOf({
        modified_nodes: ["1.1", "1.2.1"],
        replay: "match",
        verdict: "complete",
      }),
    ).toEqual({
      ok: false,
      problems: [
        "Node 1.1's files changed since its build",
        "Node 1.2.1's files changed since its build",
      ],
    });
  });

  it("reports a replay mismatch after the modified nodes", () => {
    expect(
      verificationOf({
        modified_nodes: ["1.1"],
        replay: "mismatch",
        verdict: "complete",
      }).problems,
    ).toEqual([
      "Node 1.1's files changed since its build",
      "The event log does not replay to the ledger",
    ]);
  });

  it("accepts an absent replay", () => {
    expect(
      verificationOf({ modified_nodes: [], replay: "absent", verdict: "open" }),
    ).toEqual({ ok: true, problems: [] });
  });

  it("does not treat an incomplete verdict as a problem", () => {
    for (const verdict of ["open", "buildable_now", "bounded"] as const) {
      expect(
        verificationOf({ modified_nodes: [], replay: "match", verdict }).ok,
      ).toBe(true);
    }
  });

  it("does not mutate its input", () => {
    const modified_nodes = ["1.1"];
    verificationOf({ modified_nodes, replay: "match", verdict: "complete" });
    expect(modified_nodes).toEqual(["1.1"]);
  });
});
