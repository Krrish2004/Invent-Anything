import { ok } from "../result.js";
import type { Result } from "../result.js";
import type { InventionExistingSource } from "./inventionExistingSource.js";
import type { InventionBuildOutcome } from "./inventionBuild.js";
import { violation } from "./inventionViolation.js";
import type { InventionViolation } from "./inventionViolation.js";

/** The pin found for an existing source: the lock entry, commit, version output or image digest. */
export interface InventionPin {
  readonly digest: string;
  readonly detail: string;
}

/** Why no pin was found, as the adapter explains it. */
export interface InventionNoPin {
  readonly detail: string;
}

/** One line naming an existing source, for messages and reports. */
export const describeExistingSource = (
  source: InventionExistingSource,
): string => {
  switch (source.kind) {
    case "package":
      return `${source.ecosystem} package ${source.name}@${source.version}`;
    case "git":
      return `git ${source.url} at ${source.rev}`;
    case "tool":
      return `tool ${source.name} ${source.version}`;
    case "image":
      return `image ${source.ref}@${source.digest}`;
    case "file":
      return `file ${source.path} sha256 ${source.sha256}`;
    case "invention":
      return `nested invention in ${source.path}`;
  }
};

const pinCommand = (source: InventionExistingSource): string[] => {
  switch (source.kind) {
    case "package":
      return ["ia-pin", "package", source.name, source.version];
    case "git":
      return ["ia-pin", "git", source.url, source.rev];
    case "tool":
      return ["ia-pin", "tool", source.name, source.version];
    case "image":
      return ["ia-pin", "image", source.ref, source.digest];
    case "file":
      return ["ia-pin", "file", source.path, source.sha256];
    case "invention":
      return ["ia-pin", "invention", source.path];
  }
};

/**
 * The build outcome of an existing leaf: passing with no files and no tests when
 * the workspace pins it, so the pin digest is its interface digest and dependents
 * rebuild only when the pin changes. With no pin (`null`, or a `{ detail }` saying why) it is the `existing_missing`
 * violation for `nodeId`, which the caller supplies as the last argument.
 */
export const existingBuildOutcome = (
  source: InventionExistingSource,
  pin: InventionPin | InventionNoPin | null,
  durationMs: number,
  nodeId: string,
): Result<InventionBuildOutcome, InventionViolation> =>
  pin === null || !("digest" in pin)
    ? violation(
        "existing_missing",
        nodeId,
        `${describeExistingSource(source)} is not pinned in the workspace: ${pin?.detail ?? "no pin found"}`,
      )
    : ok({
        passed: true,
        files: [],
        test_files: [],
        test_command: pinCommand(source),
        exit_code: 0,
        duration_ms: durationMs,
        interface_digest: pin.digest,
        pin: { digest: pin.digest, detail: pin.detail },
      });
