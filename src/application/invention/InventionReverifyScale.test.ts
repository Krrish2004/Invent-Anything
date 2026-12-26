import { describe, expect, it, vi } from "vitest";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { ok } from "../../domain/result.js";
import {
  newColocatedTests,
  reverifySubmission,
} from "./InventionColocatedTests.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

const LEAVES = 1500;
const NEW_TESTS = 100;
const LISTED = 6000;
// Whole-tree reverify work (one listing scan plus 1,500 per-leaf lookups) measured 21-30 ms here.
// A full-ledger scan per leaf (the v15 slowdown, even against today's index) measured 2,161 ms at
// this size; it grows with the square of the leaves, so the tree is large enough to keep it far off.
// The budget is ~15x the fixed path and ~5x under the per-leaf scan, so a loaded machine will not flake it.
const BUDGET_MS = 400;
const WS = "/work/space";
const shape = {
  workspace: WS,
  require_red: false,
  timeout_ms: 1000,
  concurrency: 1,
};
const file = (path: string) => ({ path, sha256: "a".repeat(64), loc: 1 });

const ledger = (): InventionLedger =>
  ({
    nodes: Object.fromEntries(
      Array.from({ length: LEAVES }, (_, i) => [
        String(i),
        {
          node_id: String(i),
          build: {
            build_id: i + 1,
            passed: true,
            files: [file(`src/m${i}.ts`)],
            test_files: [file(`src/m${i}.test.ts`)],
            test_command: ["t", `src/m${i}.test.ts`],
          },
          builds: [{ id: i + 1, passed: true }],
        },
      ]),
    ),
  }) as unknown as InventionLedger;

// 600 recorded tests, NEW_TESTS new colocated ones (m0..m49), the rest unrelated.
const listing = (): string[] => [
  ...Array.from({ length: LEAVES }, (_, i) => `src/m${i}.test.ts`),
  ...Array.from({ length: NEW_TESTS }, (_, i) => `src/m${i}.spec.ts`),
  ...Array.from(
    { length: LISTED - LEAVES - NEW_TESTS },
    (_, i) => `other/u${i}.test.ts`,
  ),
];

describe("reverify at scale", () => {
  it("looks up new colocated tests once per listing, not once per leaf", async () => {
    const tree = ledger();
    const listed = listing();
    expect(listed).toHaveLength(LISTED);
    const probe = { listTests: vi.fn(async () => ok(listed)) };
    const context = { probe } as unknown as InventionServiceContext;
    const started = performance.now();
    const found = await newColocatedTests(probe, WS, tree);
    const submitted = await Promise.all(
      Object.keys(tree.nodes).map((id) =>
        reverifySubmission(context, tree, id, shape),
      ),
    );
    const elapsed = performance.now() - started;

    expect(found.size).toBe(NEW_TESTS);
    submitted.forEach((submission, i) => {
      const expected =
        i < NEW_TESTS
          ? [`src/m${i}.test.ts`, `src/m${i}.spec.ts`]
          : [`src/m${i}.test.ts`];
      expect(submission.test_files).toEqual(expected);
    });
    expect(elapsed).toBeLessThan(BUDGET_MS);
  });
});
