import { describe, expect, it } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  DEVICES_MARKER,
  KERNEL64_MARKER,
} from "../../domain/invention/inventionRunnerInference.js";
import { KERNEL_MARKER } from "../../domain/invention/inventionRunnerFiles.js";
import { err, ok } from "../../domain/result.js";
import {
  hasRunnerMarker,
  isKernelWorkspace,
} from "./InventionKernelWorkspace.js";

const WS = "/work/kernel";

/** A probe whose runner facts list `files`, and the calls it got. */
const probeWith = (files: readonly string[]) => {
  const calls: string[][] = [];
  const runnerFacts = async (workspace: string, operation: string) => {
    calls.push([workspace, operation]);
    return ok({ files });
  };
  return { probe: { runnerFacts }, calls };
};

describe("isKernelWorkspace", () => {
  it("checks the requested kernel variant marker", async () => {
    const { probe } = probeWith(["Makefile", KERNEL_MARKER, DEVICES_MARKER]);
    expect(await hasRunnerMarker(probe, WS, "op", DEVICES_MARKER)).toBe(true);
    expect(await hasRunnerMarker(probe, WS, "op", KERNEL64_MARKER)).toBe(false);
  });

  it("is true when the runner facts list the kernel marker", async () => {
    const { probe, calls } = probeWith(["Makefile", KERNEL_MARKER]);
    expect(await isKernelWorkspace(probe, WS, "plan_invention")).toBe(true);
    expect(calls).toEqual([[WS, "plan_invention"]]);
  });

  it("is false for a C workspace, whose Makefile has no boot target", async () => {
    const { probe, calls } = probeWith(["Makefile"]);
    expect(await isKernelWorkspace(probe, WS, "dispatch_invention")).toBe(
      false,
    );
    expect(calls).toEqual([[WS, "dispatch_invention"]]);
    const none = probeWith([]);
    expect(await isKernelWorkspace(none.probe, WS, "op")).toBe(false);
  });

  it("is false when the runner facts cannot be read", async () => {
    const failure = new AnalysisInputError("op", { userMessage: "gone" });
    const probe = { runnerFacts: async () => err(failure) };
    expect(await isKernelWorkspace(probe, WS, "op")).toBe(false);
  });

  it("is false for a probe without the runner facts port", async () => {
    expect(await isKernelWorkspace({}, WS, "op")).toBe(false);
  });
});
