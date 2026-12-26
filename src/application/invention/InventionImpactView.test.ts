import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { impactView } from "./InventionImpactView.js";

const leaf = (id: string, file: string): InventionNode => ({
  node_id: id,
  title: `Node ${id}`,
  goal: "goal",
  knowledge: null,
  decision: null,
  build: {
    build_id: 1,
    passed: true,
    attempts: 1,
    files: [{ path: file, sha256: "a".repeat(64), loc: 1 }],
    test_files: [],
    loc: 1,
    test_command: ["true"],
    exit_code: 0,
    duration_ms: 1,
    upstream_build_ids: [],
  },
});
const fresh = startInvention("demo", "make a thing");
const ledger: InventionLedger = {
  ...fresh,
  nodes: {
    "1": {
      ...(fresh.nodes["1"] as InventionNode),
      decision: { kind: "split", glue: "g", integration: "tests" },
    } as InventionNode,
    "1.1": leaf("1.1", "src/a.ts"),
    "1.2": leaf("1.2", "src/b.ts"),
  },
};

const probe = (changedSince?: InventionBuildProbe["changedSince"]) =>
  ({
    measure: vi.fn(),
    runTest: vi.fn(),
    ...(changedSince === undefined ? {} : { changedSince }),
  }) as unknown as InventionBuildProbe;

const input = (error: unknown) => {
  expect(error).toBeInstanceOf(AnalysisInputError);
  return error as AnalysisInputError;
};

describe("impactView", () => {
  it("lists the files and the impacted nodes", async () => {
    const changedSince = vi.fn(async () => ok(["src/a.ts", "README.md"]));
    const result = await impactView(probe(changedSince), ledger, {
      workspace: "/w",
      since: "main",
    });
    expect(changedSince).toHaveBeenCalledWith(
      "/w",
      "main",
      "inspect_invention",
    );
    expect(result).toEqual({
      ok: true,
      value: {
        impact: {
          files: ["src/a.ts", "README.md"],
          changed: ["1.1"],
          rebuild: ["1"],
          rebuild_if_interface_changes: [],
        },
      },
    });
  });

  it("needs since", async () => {
    const result = await impactView(probe(vi.fn()), ledger, {
      workspace: "/w",
    });
    if (result.ok) throw new Error("expected an error");
    expect(input(result.error).issues).toEqual([
      { path: ["since"], reason: "missing_argument" },
    ]);
  });

  it("needs a probe with changedSince", async () => {
    const result = await impactView(probe(), ledger, {
      workspace: "/w",
      since: "main",
    });
    if (result.ok) throw new Error("expected an error");
    input(result.error);
  });

  it("passes a git failure through", async () => {
    const failure = new AnalysisInputError("op", { userMessage: "git failed" });
    const result = await impactView(
      probe(async () => err(failure)),
      ledger,
      { workspace: "/w", since: "nope" },
    );
    expect(result).toEqual({ ok: false, error: failure });
  });
});
