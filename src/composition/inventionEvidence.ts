import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";

import { writeEvidenceBundle } from "../application/EvidenceBundleFiles.js";
import { ArtifactResourceScope } from "../artifacts/ArtifactResourceScope.js";
import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import type { Evidence } from "../domain/evidence.js";
import { createImmutableEvidenceBundle } from "../domain/evidenceBundle.js";
import type { JsonValue } from "../domain/jsonValue.js";
import { err, ok, type Result } from "../domain/result.js";
import { createDirectAnalysis } from "./directAnalysis.js";
import {
  fileInspectorOf,
  type FileInspector,
} from "./inventionFileInspectors.js";

type ProviderTool = Parameters<
  ReturnType<typeof createDirectAnalysis>["runProviderAnalysis"]
>[1];
type Environment = Readonly<Record<string, string | undefined>>;

/** The Evidence of one analysis plus the probes that failed. */
export interface InventionTargetAnalysis {
  readonly records: readonly Evidence[];
  readonly failures: readonly { operation: string; reason: string }[];
}

/** Run REA's artifact inspection on a target, then each named operation; a failing probe becomes a failure entry. A target the artifact inspection refuses is an error that also gives the reason of each named operation, unless a named operation still reads it: then the inspection is one more failure entry. */
export const analyzeInventionTarget = async (
  environment: Environment,
  target: string,
  signal?: AbortSignal,
  operations: readonly string[] = [],
): Promise<Result<InventionTargetAnalysis, AnalysisError>> => {
  const analysis = createDirectAnalysis(environment);
  const analyzed = await analysis.runProviderAnalysis(
    target,
    "inspect_artifact",
    { integrity_policy: "fail" },
    undefined,
    signal,
  );
  const refused = analyzed.ok ? undefined : failureText(analyzed.error);
  const records: Evidence[] = analyzed.ok ? [analyzed.value] : [];
  const failures: { operation: string; reason: string }[] = [];
  if (refused !== undefined)
    failures.push({ operation: "inspect_artifact", reason: refused });
  for (const operation of operations) {
    const probed = await probe(analysis, target, operation, signal);
    if (probed.ok) records.push(probed.value);
    else failures.push({ operation, reason: probed.error });
  }
  // The artifact inspection opens only the formats it knows; a file inspector reads its own, such as a plain devicetree blob.
  if (refused !== undefined && records.length === 0) {
    // Nothing read the target, so the error also says why each named operation failed.
    const named = failures
      .slice(1)
      .map(({ operation, reason }) => `; ${operation}: ${reason}`);
    return err(
      new AnalysisInputError("gather_invention_knowledge", {
        userMessage: `REA could not inspect ${target}: ${refused}${named.join("")}`,
      }),
    );
  }
  return ok({ records, failures });
};

/** What a file inspector's refusal says. An input refusal keeps its reasons in its issues, so they are added, and so is its cure when it has one: the resolved path of a symlinked target, which the caller can pass as the target. The cure of a resource refusal is left out: it names a limit a gather request cannot set. */
const refusalText = (error: AnalysisError): string => {
  const text = error.userMessage ?? error.message;
  if (!(error instanceof AnalysisInputError)) return text;
  const cure = error.remediationAction;
  const details = [
    ...error.issues.flatMap(({ message }) => message ?? []),
    ...(cure === undefined ? [] : [cure]),
  ];
  return details.length === 0 ? text : `${text}: ${details.join("; ")}`;
};

/** Run one of REA's file inspectors on the target; its refusal, or an error it throws, is the failure reason. */
const inspectFile = async (
  inspect: FileInspector,
  target: string,
  signal: AbortSignal | undefined,
): Promise<Result<Evidence, string>> => {
  try {
    const inspected = await inspect(target, signal);
    return inspected.ok ? inspected : err(refusalText(inspected.error));
  } catch (cause) {
    return err(cause instanceof Error ? cause.message : String(cause));
  }
};

/** One follow-up probe: a file inspector when the operation names one, else REA's one-shot analysis; an operation REA does not know, which throws there, fails like any other probe. */
const probe = async (
  analysis: ReturnType<typeof createDirectAnalysis>,
  target: string,
  operation: string,
  signal: AbortSignal | undefined,
): Promise<Result<Evidence, string>> => {
  const inspect = fileInspectorOf(operation);
  if (inspect !== undefined) return inspectFile(inspect, target, signal);
  try {
    const probed = await analysis.runProviderAnalysis(
      target,
      operation as ProviderTool,
      {},
      undefined,
      signal,
    );
    return probed.ok ? probed : err(failureText(probed.error));
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    return err(`unsupported operation: ${reason}`);
  }
};

/** The code and message of REA's projected analysis failure. */
const failureText = (failure: JsonValue): string => {
  if (typeof failure !== "object" || failure === null || Array.isArray(failure))
    return JSON.stringify(failure);
  const { code, message } = failure;
  const text = typeof message === "string" ? message : "analysis failed";
  return typeof code === "string" ? `${text} (${code})` : text;
};

/** Seal Evidence records into an REA evidence bundle at the path, replacing an earlier one. */
export const writeInventionEvidenceBundle = async (
  path: string,
  records: readonly Evidence[],
  operation: string,
): Promise<Result<null, AnalysisError>> => {
  let bundle: ReturnType<typeof createImmutableEvidenceBundle>;
  try {
    bundle = createImmutableEvidenceBundle(records);
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    return err(
      new AnalysisInputError(operation, {
        userMessage: `The analysis returned Evidence that cannot be sealed into a bundle: ${reason}`,
      }),
    );
  }
  await mkdir(dirname(path), { recursive: true });
  const resources = new ArtifactResourceScope();
  const written = await writeEvidenceBundle(
    bundle,
    path,
    true,
    resources,
    undefined,
    operation,
  );
  if (written.ok) return ok(null);
  await resources.close().catch(() => undefined);
  return written;
};
