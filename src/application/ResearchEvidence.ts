import type { ArtifactResourceScope } from "../artifacts/ArtifactResourceScope.js";
import {
  AnalysisCancelledError,
  reattributedResourceConstraint,
} from "../domain/analysisErrorCore.js";
import { EvidenceIntegrityError } from "../domain/evidenceErrors.js";
import type { ProjectEvidenceBundle } from "../domain/invention/projectRecords.js";
import { err, type Result } from "../domain/result.js";
import { researchLauncher } from "../invention/ResearchRuntime.js";
import { authenticateEvidenceBundleValue } from "./EvidenceBundleFiles.js";
import { readJsonFile } from "./JsonFiles.js";

export type { ProjectEvidenceBundle };
export type ProjectEvidence = ProjectEvidenceBundle["records"][number];
type LegacyFailure = Extract<
  ReturnType<typeof authenticateEvidenceBundleValue>,
  { ok: false }
>["error"];
type ResearchResult = Result<ProjectEvidenceBundle, LegacyFailure>;
type Options = { operation: string; signal?: AbortSignal | undefined };
type ResearchReader = {
  authenticateOwnedEvidenceBundleValue: (
    input: unknown,
    path: string,
    options: Options & { immutable: true },
  ) => Promise<ResearchResult>;
};

/** The caller transfers ownership of its parsed JSON to the immutable reader. */
export const authenticateResearchEvidence = async (
  value: unknown,
  path: string,
  options: Options,
): Promise<ResearchResult> => {
  const { operation, signal } = options;
  if (signal?.aborted)
    return err(new AnalysisCancelledError(operation, { cause: signal.reason }));
  if (
    value === null ||
    typeof value !== "object" ||
    !Object.hasOwn(value, "evidence_format")
  )
    return authenticateEvidenceBundleValue(value, path, {
      operation,
      immutable: true,
    });
  // Only the installed REA runtime can authenticate revisioned subjects and manifests.
  let reader: ResearchReader;
  try {
    const launcher = researchLauncher();
    if (!launcher) throw new Error("Missing bundled REA runtime.");
    reader = await import(
      new URL("../dist/application/EvidenceBundleFiles.js", launcher).href
    );
  } catch (cause) {
    if (signal?.aborted)
      return err(
        new AnalysisCancelledError(operation, { cause: signal.reason }),
      );
    return err(
      new EvidenceIntegrityError("Cannot authenticate revisioned evidence.", {
        cause,
        userMessage:
          "Unable to run the bundled REA evidence reader. Check the IA installation and retry.",
      }),
    );
  }
  const result = await reader.authenticateOwnedEvidenceBundleValue(
    value,
    path,
    { operation, immutable: true, signal },
  );
  if (result.ok) return result;
  if (result.error._tag === "AnalysisResourceConstraintError")
    return err(
      reattributedResourceConstraint(operation, result.error, {
        cause: result.error,
      }),
    );
  if (signal?.aborted || result.error._tag === "AnalysisCancelledError")
    return err(
      new AnalysisCancelledError(operation, {
        cause: signal?.reason ?? result.error,
      }),
    );
  return err(
    new EvidenceIntegrityError("REA evidence authentication failed", {
      cause: result.error,
      userMessage: result.error.userMessage ?? result.error.message,
    }),
  );
};

export const readResearchEvidence = async (
  path: string,
  signal?: AbortSignal,
  resources?: ArtifactResourceScope,
  operation = "import_evidence_bundle",
): Promise<ResearchResult> => {
  const loaded = await readJsonFile(path, signal, resources, operation);
  return loaded.ok
    ? authenticateResearchEvidence(loaded.value, path, { operation, signal })
    : loaded;
};
