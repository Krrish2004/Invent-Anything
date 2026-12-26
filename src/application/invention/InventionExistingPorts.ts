import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type {
  InventionNoPin,
  InventionPin,
} from "../../domain/invention/inventionExisting.js";
import type { InventionExistingSource } from "../../domain/invention/inventionExistingSource.js";
import type { InventionPriorArt } from "../../domain/invention/inventionMaintenanceResults.js";
import type { Result } from "../../domain/result.js";

/** A registry IA may search for prior art when the workspace config lists it. */
export type InventionRegistry = "npm" | "pypi" | "crates" | "github";

/** An external package a file imports, with the version to pin. */
export interface InventionImportedPackage {
  readonly ecosystem: "npm" | "pypi" | "crates" | "go";
  readonly name: string;
  readonly version: string;
}

/** Probe ports for existing software: pins, external imports and prior art. */
export interface InventionExistingPorts {
  /** The pin of existing software in the workspace (lock entry, commit, version output or image digest); null or a detail when absent. */
  readonly pinOf?: (
    workspace: string,
    source: InventionExistingSource,
    operation: string,
  ) => Promise<Result<InventionPin | InventionNoPin | null, AnalysisError>>;
  /** The external packages each file imports with their versions; a package with no resolvable version is left out. */
  readonly packageImports?: (
    workspace: string,
    files: readonly string[],
    operation: string,
  ) => Promise<
    Result<
      ReadonlyMap<string, readonly InventionImportedPackage[]>,
      AnalysisError
    >
  >;
  /** Existing software that may do a job: local sources first, then only the listed registries. */
  readonly priorArt?: (
    workspace: string,
    query: {
      readonly words: readonly string[];
      readonly registries: readonly InventionRegistry[];
    },
    operation: string,
  ) => Promise<Result<readonly InventionPriorArt[], AnalysisError>>;
}
