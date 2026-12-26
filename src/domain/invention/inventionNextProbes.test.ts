import { describe, expect, it } from "vitest";
import type { Evidence } from "../evidence.js";
import { nextProbesOf } from "./inventionNextProbes.js";

const branch = (operation: string | null) => ({
  branch_id: `aib_${"1".repeat(64)}`,
  reason: "unknown-format",
  detail: "d",
  evidence_id: `ev_${"2".repeat(64)}`,
  next_probe:
    operation === null
      ? null
      : { operation, rationale: "r", authority: "artifact-bytes" },
});
const inspect = (...operations: (string | null)[]) =>
  ({
    operation: "inspect_artifact",
    normalized_result: {
      unexplored_branches: operations.map(branch),
    },
  }) as unknown as Evidence;

describe("nextProbesOf", () => {
  it("is empty for generic records", () => {
    const generic = {
      operation: "list_strings",
      normalized_result: {},
    } as unknown as Evidence;
    expect(nextProbesOf([generic])).toEqual([]);
  });

  it("lists distinct operations in record order, skipping branches with no probe", () => {
    const records = [inspect("b", null, "a"), inspect("a", "c")];
    expect(nextProbesOf(records)).toEqual(["b", "a", "c"]);
  });
});
