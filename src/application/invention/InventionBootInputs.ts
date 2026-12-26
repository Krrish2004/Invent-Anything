import {
  bootSideFileExpect,
  bootTestFilesOfRun,
  isBootExpectFile,
} from "../../domain/invention/inventionBootTestCommand.js";
import { repeatFileOf } from "../../domain/invention/inventionFlake.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";

export const bootInputSelection = (command: readonly string[] = []) => {
  const required = bootTestFilesOfRun(command);
  const expects = new Set(required.filter(isBootExpectFile));
  const repeat = repeatFileOf(command);
  const uses = (path: string): boolean => {
    const expect = bootSideFileExpect(path);
    return (
      expect !== undefined &&
      expects.has(expect) &&
      (!path.endsWith(".repeat") || path === repeat)
    );
  };
  return { required, hasTests: expects.size > 0, uses };
};

export const plainTestPath = (path: string): string =>
  path.replace(/^(?:\.\/)+/u, "");

export const bootInputsOf = async (
  probe: Pick<InventionBuildProbe, "listBootInputs">,
  request: {
    readonly workspace: string;
    readonly test_command?: readonly string[] | undefined;
  },
  operation: string,
) => {
  const selection = bootInputSelection(request.test_command);
  return {
    ...selection,
    listed: selection.hasTests
      ? await probe.listBootInputs?.(request.workspace, operation)
      : undefined,
  };
};
