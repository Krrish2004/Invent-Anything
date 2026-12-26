import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import type {
  InventionNoPin,
  InventionPin,
} from "../domain/invention/inventionExisting.js";
import { describeExistingSource } from "../domain/invention/inventionExisting.js";
import type { InventionExistingSource } from "../domain/invention/inventionExistingSource.js";
import { err, ok, type Result } from "../domain/result.js";
import {
  cratesPin,
  goPin,
  mavenPin,
  npmPin,
  pypiPin,
} from "./InventionLockfilePins.js";
import { filePin } from "./InventionFilePin.js";
import {
  gitPin,
  imagePin,
  systemPackagePin,
  toolPin,
} from "./InventionSystemPins.js";

type Found = InventionPin | InventionNoPin;

const lockfileLookups = {
  npm: npmPin,
  pypi: pypiPin,
  crates: cratesPin,
  go: goPin,
  maven: mavenPin,
} as const;

const find = (
  workspace: string,
  source: InventionExistingSource,
): Promise<Found> => {
  switch (source.kind) {
    case "package":
      return source.ecosystem === "apt" || source.ecosystem === "dnf"
        ? systemPackagePin(source)
        : lockfileLookups[source.ecosystem](
            workspace,
            source.name,
            source.version,
          );
    case "git":
      return gitPin(workspace, source);
    case "tool":
      return toolPin(source);
    case "image":
      return imagePin(source);
    case "file":
      return filePin(workspace, source);
    case "invention":
      return Promise.resolve({
        detail: "nested inventions are pinned by the invention service",
      });
  }
};

/**
 * The pin of existing software in the workspace: the lock entry, installed version, commit,
 * version output or image id, with its sha256 digest. A missing file, missing program or
 * version mismatch is `ok({ detail })`; only real I/O failures are errors.
 */
export const pinExistingSource = async (
  workspace: string,
  source: InventionExistingSource,
  operation: string,
): Promise<Result<InventionPin | InventionNoPin | null, AnalysisError>> => {
  try {
    return ok(await find(workspace, source));
  } catch (cause: unknown) {
    return err(
      new AnalysisInputError(operation, {
        userMessage: `Could not pin ${describeExistingSource(source)}: ${cause instanceof Error ? cause.message : String(cause)}`,
        cause,
      }),
    );
  }
};
