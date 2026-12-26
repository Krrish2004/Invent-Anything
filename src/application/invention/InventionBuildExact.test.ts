import { describe, expect, it } from "vitest";

import { ok } from "../../domain/result.js";
import type {
  InventionBuildProbe,
  InventionMutationRun,
} from "./InventionBuildChanges.js";
import { requireMutation } from "./InventionBuildChecks.js";

const two = [
  {
    file: "b.ts",
    line: 2,
    operator: "n->n+1",
    column: 16,
    original: "1",
    replacement: "1 + 1",
  },
  { file: "b.ts", line: 2, operator: "n->n+1", column: 23 },
];

const run = async (ignore: readonly object[] = []) => {
  const result: InventionMutationRun = {
    mutants: 4,
    killed: 2,
    survivors: two,
  };
  const probe = {
    mutationCheck: async () => ok(result),
  } as unknown as InventionBuildProbe;
  const request = {
    workspace: "/w",
    node_id: "1.2",
    files: ["b.ts"],
    test_files: [],
    edited_files: [],
    require_red: false,
    test_command: ["node", "t.mjs"],
    timeout_ms: 1000,
    require_mutation: { min_score: 0.9, max_mutants: 8, ignore },
  } as never;
  const files = [{ path: "b.ts", sha256: "a".repeat(64), loc: 5 }];
  const outcome = await requireMutation(probe, request, files);
  return !outcome.ok && "message" in outcome.error ? outcome.error.message : "";
};

describe("require_mutation survivors", () => {
  it("lists file:line:column original->replacement when known", async () => {
    const text = await run();
    expect(text).toContain("b.ts:2:16 1->1 + 1");
    expect(text).toContain("b.ts:2:23 n->n+1");
  });

  it("ignores one column only", async () => {
    const text = await run([
      { file: "b.ts", line: 2, operator: "n->n+1", column: 16, reason: "eq" },
    ]);
    expect(text).not.toContain("b.ts:2:16");
    expect(text).toContain("b.ts:2:23");
  });
});
