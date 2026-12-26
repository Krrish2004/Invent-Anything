import { describe, expect, it } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import {
  linkedPorts,
  type InventionLinkedLedgerPorts,
  type ReadLedger,
} from "./InventionLinkedLedgerPorts.js";

const unused = async () => err(new AnalysisInputError("unused"));

describe("linkedPorts", () => {
  it("returns the same probe object", () => {
    const probe: InventionBuildProbe = { measure: unused, runTest: unused };
    expect(linkedPorts(probe)).toBe(probe);
  });

  it("reads an absent port as undefined", () => {
    const probe: InventionBuildProbe = { measure: unused, runTest: unused };
    expect(linkedPorts(probe).readLinkedLedger).toBeUndefined();
    expect(linkedPorts(probe).nestedWorkspace).toBeUndefined();
  });

  it("gives the ports of a probe that has them", async () => {
    const readLinkedLedger: ReadLedger = async () => ok(null);
    const nestedWorkspace = async (workspace: string, path: string) =>
      ok(`${workspace}/${path}`);
    const probe: InventionBuildProbe & InventionLinkedLedgerPorts = {
      measure: unused,
      runTest: unused,
      readLinkedLedger,
      nestedWorkspace,
    };
    const ports = linkedPorts(probe);
    expect(ports.readLinkedLedger).toBe(readLinkedLedger);
    expect(await ports.nestedWorkspace?.("/w", "mm", "test")).toEqual({
      ok: true,
      value: "/w/mm",
    });
  });
});
