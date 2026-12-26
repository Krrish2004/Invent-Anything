import { KERNEL_MARKER } from "../../domain/invention/inventionRunnerFiles.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";

/** True when the workspace's runner facts list the given marker. */
export const hasRunnerMarker = async (
  probe: Pick<InventionBuildProbe, "runnerFacts">,
  workspace: string,
  operation: string,
  marker: string,
): Promise<boolean> => {
  const facts = await probe.runnerFacts?.(workspace, operation);
  return facts?.ok === true && facts.value.files.includes(marker);
};

/**
 * True when the workspace is a kernel workspace: its runner facts can be read and list the kernel
 * marker (a Makefile with a `boot` target beside `arch/linker.ld`). False when the probe has no
 * runner facts port or the read fails, so a caller then treats the workspace as an ordinary one.
 */
export const isKernelWorkspace = (
  probe: Pick<InventionBuildProbe, "runnerFacts">,
  workspace: string,
  operation: string,
): Promise<boolean> =>
  hasRunnerMarker(probe, workspace, operation, KERNEL_MARKER);
