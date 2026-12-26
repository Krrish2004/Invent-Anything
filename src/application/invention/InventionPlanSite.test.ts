import { describe, expect, it } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { KERNEL_MARKER } from "../../domain/invention/inventionRunnerFiles.js";
import {
  DEVICES_MARKER,
  DRIVERS_MARKER,
  KERNEL64_MARKER,
} from "../../domain/invention/inventionRunnerInference.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { briefOf } from "./InventionPlanNode.js";
import { planSiteOf } from "./InventionPlanSite.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
  type InventionWorkspaceConfig,
} from "./InventionServiceSupport.js";

const WS = "/work/kernel";
const LEDGER = startInvention("Kernel", "boot a kernel with a virtio driver");
const CONFIG: InventionWorkspaceConfig = {
  planner: {
    command: ["planner", "--brief"],
    timeout_ms: 1000,
    attempts: 2,
    panel: { size: 2, depth: 0 },
  },
  test_runner: { command: ["make", "test"] },
};

/**
 * The plan site of a workspace whose probe has the given ports, and the root's planning brief
 * built from that site's fields as `planNode` builds it.
 */
const planned = async (ports: object, nested?: boolean) => {
  const context: InventionServiceContext = {
    store: {} as unknown as InventionLedgerStore,
    probe: ports as unknown as InventionBuildProbe,
    queue: new WorkspaceQueue(),
  };
  const made = await planSiteOf(
    context,
    { workspace: WS, ...(nested !== undefined && { nested }) },
    CONFIG,
  );
  if (!made.ok) throw made.error;
  const { site } = made.value;
  const brief = await briefOf(context, site, { ledger: LEDGER, nodeId: "1" });
  return { site, brief };
};

const facts = (files: readonly string[]) => ({
  runnerFacts: async () => ok({ files }),
});
const KERNEL_FACTS = facts(["Makefile", KERNEL_MARKER]);

describe("planSiteOf", () => {
  it("keeps the configured panel and marks nested only on opt-in", async () => {
    const enabled = (await planned({}, true)).site;
    expect(enabled.nested).toBe(true);
    expect(enabled.planner.panel).toEqual({ size: 2, depth: 0 });
    expect((await planned({}, false)).site).not.toHaveProperty("nested");
    expect((await planned({})).site).not.toHaveProperty("nested");
  });
  it("marks a kernel workspace, so that its planning brief carries the kernel conventions", async () => {
    const { site, brief } = await planned(KERNEL_FACTS);
    expect(site.kernelBrief).toEqual({ x64: false });
    expect(site.runner).toEqual(["make", "test"]);
    expect(site.command).toEqual(["planner", "--brief"]);
    expect(brief).toContain("## Kernel conventions");
    expect(brief).toContain("tests/boot_<name>.expect");
  });

  it("forwards architecture and driver facts through the planner brief", async () => {
    const { site, brief } = await planned(
      facts([
        "Makefile",
        KERNEL_MARKER,
        KERNEL64_MARKER,
        DEVICES_MARKER,
        DRIVERS_MARKER,
        "arch/frame.h",
        "arch/mmio.h",
      ]),
    );
    expect(site.kernelBrief).toEqual({
      x64: true,
      drivers: {
        driversFolder: true,
        frameFiles: "per-frame",
        frameHelper: true,
        mmioHelper: true,
      },
    });
    expect(brief).toContain("x86-64 kernel workspace");
    expect(brief).toContain("## Driver conventions");
    expect(brief).toContain("drivers/");
    expect(brief).toContain("arch/mmio.h");
    expect(brief).toContain("arch/frame.h");
  });

  it("leaves a C workspace unmarked, and its brief without the section", async () => {
    const { site, brief } = await planned(facts(["Makefile"]));
    expect(site).not.toHaveProperty("kernelBrief");
    expect(site.runner).toEqual(["make", "test"]);
    expect(brief).toContain("This is a C workspace");
    expect(brief).not.toContain("Kernel conventions");
  });

  it("leaves the workspace unmarked when the facts cannot be read or the port is missing", async () => {
    const failure = new AnalysisInputError("op", { userMessage: "gone" });
    const unread = await planned({ runnerFacts: async () => err(failure) });
    expect(unread.site).not.toHaveProperty("kernelBrief");
    expect(unread.brief).not.toContain("Kernel conventions");
    const bare = await planned({});
    expect(bare.site).not.toHaveProperty("kernelBrief");
    expect(bare.brief).not.toContain("Kernel conventions");
  });

  it("reads the runner facts once, as plan_invention", async () => {
    const calls: string[][] = [];
    await planned({
      runnerFacts: async (workspace: string, operation: string) => {
        calls.push([workspace, operation]);
        return ok({ files: ["Makefile", "Makefile:boot"] });
      },
    });
    expect(calls).toEqual([[WS, "plan_invention"]]);
  });
});
