import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  failureReason,
  memoizedScans,
  rebuildReasonOf,
  submissionFor,
} from "./InventionReverifySubmission.js";
import { WorkspaceQueue } from "./InventionServiceSupport.js";

const WS = "/work/space";
const shape = {
  workspace: WS,
  require_red: false,
  timeout_ms: 1000,
  concurrency: 1,
};
const file = (path: string, measure?: "diff") => ({
  path,
  sha256: "a".repeat(64),
  loc: 1,
  ...(measure && { measure }),
});
const ledgerWith = (node: object) =>
  ({ nodes: { "1": { node_id: "1", ...node } } }) as unknown as InventionLedger;

describe("submissionFor", () => {
  it("resubmits a recorded build with its files, tests and command", () => {
    const ledger = ledgerWith({
      build: {
        files: [file("a.ts"), file("b.ts", "diff")],
        test_files: [file("a.test.ts")],
        test_command: ["t", "a.test.ts"],
      },
    });
    expect(submissionFor(ledger, "1", shape)).toMatchObject({
      files: ["a.ts"],
      edited_files: ["b.ts"],
      test_files: ["a.test.ts"],
      test_command: ["t", "a.test.ts"],
    });
  });

  it("re-pins an existing leaf with no files and no command", () => {
    const ledger = ledgerWith({
      build: { files: [], test_files: [], pin: { digest: "d", detail: "x" } },
    });
    const resubmitted = submissionFor(ledger, "1", shape);
    expect(resubmitted).toMatchObject({ files: [], test_files: [] });
    expect(resubmitted.test_command).toBeUndefined();
  });

  it("submits an unbuilt leaf's planned files and isolates concurrent red checks", () => {
    const ledger = ledgerWith({
      build: null,
      decision: { kind: "buildable", files: ["c.ts"] },
    });
    expect(submissionFor(ledger, "1", shape)).toMatchObject({
      files: ["c.ts"],
    });
    expect(
      submissionFor(ledger, "1", {
        ...shape,
        require_red: true,
        concurrency: 2,
      }),
    ).toMatchObject({ isolate: true });
    expect(submissionFor(ledger, "1", shape).isolate).toBeUndefined();
  });
});

describe("failureReason", () => {
  const failedWith = (output_tail: string) =>
    ok({ build: { passed: false, output_tail } }) as never;

  it("tells a failed run from a refusal", () => {
    expect(failureReason("1.2", ok({}) as never)).toBe(
      "Node 1.2's rebuild ran and its tests failed.",
    );
    const refusal = err(new AnalysisInputError("op", { userMessage: "nope" }));
    expect(failureReason("1.2", refusal as never)).toBe(
      "Node 1.2's rebuild was refused: nope",
    );
  });

  it("ends a failed run with the lines that name the failing tests", () => {
    const output = "✔ reads (1ms)\n✖ joins the parts (2ms)\nℹ fail 1";
    expect(failureReason("1.2", failedWith(output))).toBe(
      "Node 1.2's rebuild ran and its tests failed: ✖ joins the parts",
    );
    expect(failureReason("1", failedWith("not ok 1 - a\nnot ok 2 - b"))).toBe(
      "Node 1's rebuild ran and its tests failed: not ok 1 - a\nnot ok 2 - b",
    );
  });

  it("quotes the end of an output that names no failing test", () => {
    expect(failureReason("1.2", failedWith("\nSegmentation fault\n"))).toBe(
      "Node 1.2's rebuild ran and its tests failed: Segmentation fault",
    );
  });

  it("keeps the plain sentence when the run printed nothing", () => {
    expect(failureReason("1.2", failedWith(" \n"))).toBe(
      "Node 1.2's rebuild ran and its tests failed.",
    );
  });
});

describe("rebuildReasonOf", () => {
  const refused = "Node 1.1's rebuild was refused: nope";
  const failed = "Node 1's rebuild ran and its tests failed: ✖ joins\n✖ boots";
  const stale =
    "Node 1.2 passed its rebuild but its files still differ from the recorded build, so IA did not rebuild it again.";

  it("finds the reason of the node and not of a node whose id starts the same", () => {
    expect(rebuildReasonOf("1", [stale, refused, failed])).toBe(failed);
    expect(rebuildReasonOf("1.1", [stale, refused, failed])).toBe(refused);
  });

  it("finds nothing for a node without a reason line", () => {
    expect(rebuildReasonOf("1.2", [stale, refused, failed])).toBeUndefined();
    expect(rebuildReasonOf("1", [])).toBeUndefined();
  });

  it("finds what failureReason wrote", () => {
    const reason = failureReason("1.2.1", ok({}) as never);
    expect(rebuildReasonOf("1.2.1", [stale, reason])).toBe(reason);
  });
});

describe("memoizedScans", () => {
  const contextWith = (probe: Partial<InventionBuildProbe>) =>
    ({
      store: { read: async () => ok(null), write: async () => ok(null) },
      probe: { measure: vi.fn(), runTest: vi.fn(), ...probe },
      queue: new WorkspaceQueue(),
    }) as unknown as InventionServiceContext;

  it("lists tests once per workspace and scans each file set once", async () => {
    const listTests = vi.fn(async () => ok(["a.test.ts"]));
    const imports = vi.fn(async () => ok(new Map<string, string[]>()));
    const { probe } = memoizedScans(contextWith({ listTests, imports }));
    await probe.listTests?.(WS, "op");
    await probe.listTests?.(WS, "op");
    await probe.listTests?.("/other", "op");
    expect(listTests).toHaveBeenCalledTimes(2);
    await probe.imports?.(WS, ["a.ts", "b.ts"], "op");
    await probe.imports?.(WS, ["a.ts", "b.ts"], "op");
    await probe.imports?.(WS, ["a.ts"], "op");
    expect(imports).toHaveBeenCalledTimes(2);
  });

  it("passes valueOnly through and keeps value-only scans apart from full ones", async () => {
    const imports = vi.fn(async () => ok(new Map<string, string[]>()));
    const { probe } = memoizedScans(contextWith({ imports }));
    await probe.imports?.(WS, ["a.ts"], "op");
    await probe.imports?.(WS, ["a.ts"], "op", { valueOnly: true });
    await probe.imports?.(WS, ["a.ts"], "op", { valueOnly: true });
    expect(imports).toHaveBeenCalledTimes(2);
    expect(imports).toHaveBeenLastCalledWith(WS, ["a.ts"], "op", {
      valueOnly: true,
    });
  });

  it("leaves a probe without scans as it is", () => {
    const context = contextWith({});
    const { probe } = memoizedScans(context);
    expect(probe.listTests).toBeUndefined();
    expect(probe.imports).toBeUndefined();
  });
});
