import { describe, expect, it } from "vitest";
import { inventionDecisionSchema } from "./inventionLedger.js";
import {
  NESTED_DECISION_LINE,
  nestedGuidance,
  nestedUpstreamLine,
} from "./inventionNestedBrief.js";
import { inventionNestedSourceSchema } from "./inventionNestedSource.js";

// The one-line texts of inventionNestedBrief.ts. The planner section is tested in
// inventionNestedBrief.test.ts.

describe("NESTED_DECISION_LINE", () => {
  const label = "- nested invention: ";
  const tail = " (no files)";

  it("is one line: the label, a decision as JSON and the note on files", () => {
    expect(NESTED_DECISION_LINE.startsWith(label)).toBe(true);
    expect(NESTED_DECISION_LINE.endsWith(tail)).toBe(true);
    expect(NESTED_DECISION_LINE).not.toContain("\n");
  });

  it("holds a buildable decision with a nested source and no files", () => {
    const json = NESTED_DECISION_LINE.slice(label.length, -tail.length);
    const { existing, ...rest } = JSON.parse(json) as {
      existing: { source: unknown };
      [field: string]: unknown;
    };
    // The fields beside `existing` are checked against the ledger's own decision schema.
    expect(inventionDecisionSchema.safeParse(rest).success).toBe(true);
    expect(rest).toMatchObject({
      kind: "buildable",
      estimated_loc: 1,
      depends_on: [],
    });
    expect(rest).not.toHaveProperty("files");
    expect(inventionNestedSourceSchema.safeParse(existing.source).success).toBe(
      true,
    );
    expect(existing).toEqual({
      source: { kind: "invention", path: "mm", runner: "c" },
    });
  });
});

describe("nestedGuidance", () => {
  it("sends the agent to the folder, then to a pin with no files", () => {
    const text = nestedGuidance("mm");
    for (const phrase of [
      "This node is a nested invention",
      "in the folder mm/ of this workspace",
      "IA pins it and does not build it here",
      "(or ia invent) with that folder as the workspace",
      "until the invention there is complete",
      "call submit_invention_build for this node with files [], test_files [] and edited_files []",
    ])
      expect(text).toContain(phrase);
  });

  it("names the folder the same way however the path is written", () => {
    expect(nestedGuidance("./drivers/gpu/")).toBe(
      nestedGuidance("drivers/gpu"),
    );
    expect(nestedGuidance("drivers/gpu")).toContain(
      "in the folder drivers/gpu/ of this workspace",
    );
  });
});

describe("nestedUpstreamLine", () => {
  it("names the folder and says how to use its files", () => {
    expect(nestedUpstreamLine("mm")).toBe(
      "nested invention in mm/ (read its files there and use them by relative path; never edit them)",
    );
    expect(nestedUpstreamLine("./drivers/gpu/")).toBe(
      nestedUpstreamLine("drivers/gpu"),
    );
    expect(nestedUpstreamLine("drivers/gpu")).toContain(" in drivers/gpu/ (");
  });
});
