import type { ExecutionOptions } from "../application/AnalysisProvider.js";
import type { AnalysisError } from "../domain/analysisErrorBase.js";
import type { Evidence } from "../domain/evidence.js";
import type { GatherFileInspector } from "../domain/invention/inventionGatherFields.js";
import { MAX_INSPECT_ELF_NOTE_ENTRIES } from "../domain/native/elfNotes.js";
import type { Result } from "../domain/result.js";
import {
  createDevicetreeService,
  createElfNotesService,
  createKernelBuildConfigService,
  createKernelModuleService,
} from "./binaryDiagnostics.js";

/** One of REA's file inspectors, run once on the file at an absolute path. */
export type FileInspector = (
  path: string,
  signal?: AbortSignal,
) => Promise<Result<Evidence, AnalysisError>>;

/** What every one-shot inspection service of binaryDiagnostics.ts offers. */
interface InspectionService {
  inspect(
    rawInput: unknown,
    options?: ExecutionOptions,
  ): Promise<Result<Evidence, AnalysisError>>;
  close(): Promise<void>;
}

/** Make a service for one inspection and close it afterwards, also when the inspection throws. The limits are input fields set above the inspector's defaults, since a gather request cannot set them. */
export const oneShot =
  (
    create: () => InspectionService,
    limits: Readonly<Record<string, number>> = {},
  ): FileInspector =>
  async (path, signal) => {
    const service = create();
    try {
      return await service.inspect(
        { path, ...limits },
        signal === undefined ? {} : { signal },
      );
    } finally {
      await service.close();
    }
  };

/** The notes inspector fails whole, with no partial result, on a file with more notes than its budget: 32 by default, and a note listed by both PT_NOTE and SHT_NOTE counts twice. A gather request cannot raise the budget, so the inspector runs at the schema's ceiling. */
const ELF_NOTE_LIMITS = { max_entries: MAX_INSPECT_ELF_NOTE_ENTRIES };

/** The inspector of every name a target gather may give; a name added to the domain list without an inspector fails the type check. */
const INSPECTORS: Readonly<Record<GatherFileInspector, FileInspector>> = {
  inspect_kernel_module: oneShot(createKernelModuleService),
  inspect_kernel_build_config: oneShot(createKernelBuildConfigService),
  inspect_devicetree: oneShot(createDevicetreeService),
  inspect_elf_notes: oneShot(createElfNotesService, ELF_NOTE_LIMITS),
};

/** An own key of the table: an inherited name such as constructor is not an inspector. */
const listed = (operation: string): operation is GatherFileInspector =>
  Object.hasOwn(INSPECTORS, operation);

/** The file inspector an operation names, or undefined when the name is not one of them. */
export const fileInspectorOf = (
  operation: string,
): FileInspector | undefined =>
  listed(operation) ? INSPECTORS[operation] : undefined;
