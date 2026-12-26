import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

import {
  TOOL_BENCHMARK_MAX_INPUTS,
  TOOL_BENCHMARK_MAX_REPEATS,
  type ToolBenchmarkReport,
  type ToolResourceMeasurement,
} from "../domain/invention/toolBenchmark.js";
import { toolInputSchema } from "../domain/invention/toolCreator.js";
import type { OwnedFileHandle } from "../filesystem/OwnedFileHandle.js";
import { hashStableFile } from "../filesystem/StableFileHash.js";
import {
  executeTool,
  executeToolWithResources,
  gnuTimeUnavailable,
} from "./ToolRuntime.js";

const MAX_ARTIFACT_BYTES = 64 * 1024 * 1024;
const BENCHMARK_TIMEOUT_MS = 120_000;

interface Artifact {
  readonly path: string;
  readonly language: "rust" | "javascript";
}

interface PinnedArtifact extends Artifact {
  readonly sha256: string;
  readonly label: "reference" | "candidate";
}

type ReferenceArtifact = Artifact & { readonly sha256: string };

const artifactDigest = async (
  path: string,
  signal?: AbortSignal,
): Promise<string> => {
  signal?.throwIfAborted();
  const info = await stat(path);
  if (!info.isFile() || info.size > MAX_ARTIFACT_BYTES)
    throw new Error(
      `Benchmark artifact must be a regular file of at most ${MAX_ARTIFACT_BYTES} bytes: ${path}`,
    );
  let failedClose: OwnedFileHandle | undefined;
  try {
    const fingerprint = await hashStableFile(path, {
      ...(signal === undefined ? {} : { signal }),
      retainFailedClose: (owner) => {
        failedClose = owner;
      },
    });
    if (fingerprint.bytes > MAX_ARTIFACT_BYTES)
      throw new Error(`Benchmark artifact exceeded its size limit: ${path}`);
    return fingerprint.sha256;
  } catch (cause) {
    // The hash error retains its descriptor owner if this retry still fails.
    await failedClose?.close().catch(() => undefined);
    throw cause;
  }
};

const assertPinned = async (artifact: PinnedArtifact, signal?: AbortSignal) => {
  const actual = await artifactDigest(artifact.path, signal);
  if (actual !== artifact.sha256)
    throw new Error(
      `Benchmark ${artifact.label} digest changed for ${artifact.path}. Expected ${artifact.sha256}, found ${actual}. Review and pin the intended artifact.`,
    );
};

const withPin = async <T>(
  artifact: PinnedArtifact,
  signal: AbortSignal | undefined,
  run: () => Promise<T>,
): Promise<T> => {
  await assertPinned(artifact, signal);
  const result = await run();
  await assertPinned(artifact, signal);
  return result;
};

const runPinned = (
  artifact: PinnedArtifact,
  input: string,
  signal?: AbortSignal,
) =>
  withPin(artifact, signal, () =>
    executeTool(artifact.path, artifact.language, input, signal),
  );

const referencePin = (reference: ReferenceArtifact): PinnedArtifact => {
  if (!/^[0-9a-f]{64}$/u.test(reference.sha256))
    throw new Error(
      "Supply the pinned reference as a lowercase SHA-256 digest.",
    );
  return { ...reference, path: resolve(reference.path), label: "reference" };
};

/** Confirm the approved reference digest without executing its code. */
export const checkReference = async (
  reference: ReferenceArtifact,
  signal?: AbortSignal,
): Promise<void> => await assertPinned(referencePin(reference), signal);

/** Obtain an expected result from the approved, digest-checked reference. */
export const runReference = async (
  reference: ReferenceArtifact,
  input: string,
  signal?: AbortSignal,
): Promise<unknown> =>
  (await runPinned(referencePin(reference), input, signal)).output;

type Samples = ToolBenchmarkReport["cold"];
type BenchmarkCase = { input: string; expected: unknown };

interface BenchmarkRun {
  readonly reference: PinnedArtifact;
  readonly candidate: PinnedArtifact;
  readonly inputs: readonly string[];
  readonly cases: BenchmarkCase[];
  readonly signal: AbortSignal;
}

const sampleRound = async (
  run: BenchmarkRun,
  round: number,
  samples: Samples,
) => {
  const { reference, candidate, inputs, cases, signal } = run;
  for (const [index, input] of inputs.entries()) {
    const referenceFirst = (round + index) % 2 === 0;
    const first = await runPinned(
      referenceFirst ? reference : candidate,
      input,
      signal,
    );
    const second = await runPinned(
      referenceFirst ? candidate : reference,
      input,
      signal,
    );
    const [baseline, proposed] = referenceFirst
      ? [first, second]
      : [second, first];
    const workload = index + 1;
    if (!isDeepStrictEqual(baseline.output, proposed.output))
      throw new Error(
        `Benchmark output mismatch on workload ${workload} at round ${round}. Compare the candidate's JSON with the pinned reference.`,
      );
    if (round === 0) cases.push({ input, expected: baseline.output });
    else if (!isDeepStrictEqual(baseline.output, cases[index]?.expected))
      throw new Error(
        `Benchmark output changed between runs for workload ${workload} at round ${round}. Use a deterministic reference and candidate.`,
      );
    samples.reference_ms.push(baseline.elapsed_ms);
    samples.candidate_ms.push(proposed.elapsed_ms);
  }
};

const median = (samples: readonly number[]): number => {
  const sorted = samples.toSorted((left, right) => left - right);
  const half = Math.floor(sorted.length / 2);
  const upper = sorted[half];
  if (upper === undefined)
    throw new Error("Benchmark produced no warm measurements.");
  const lower = sorted[half - 1] ?? upper;
  return sorted.length % 2 === 0 ? (lower + upper) / 2 : upper;
};

const measureRounds = async (run: BenchmarkRun, repeats: number) => {
  const cold: Samples = { reference_ms: [], candidate_ms: [] };
  const warm: Samples = { reference_ms: [], candidate_ms: [] };
  await sampleRound(run, 0, cold);
  for (let round = 1; round <= repeats; round += 1)
    await sampleRound(run, round, warm);
  await Promise.all([
    assertPinned(run.reference, run.signal),
    assertPinned(run.candidate, run.signal),
  ]);
  run.signal.throwIfAborted();
  return { cold, warm };
};

const measureResourceSample = async (
  artifact: PinnedArtifact,
  workload: BenchmarkCase,
  signal: AbortSignal,
): Promise<{
  readonly measurement: ToolResourceMeasurement | null;
  readonly reason?: string;
}> => {
  const result = await withPin(artifact, signal, () =>
    executeToolWithResources({
      path: artifact.path,
      language: artifact.language,
      input: workload.input,
      signal,
    }),
  );
  if (result.kind === "unavailable")
    return { measurement: null, reason: result.reason };
  if (!isDeepStrictEqual(result.output, workload.expected))
    throw new Error(
      `Benchmark ${artifact.label} output mismatch on workload 1 during the resource pass. The JSON must match the original run.`,
    );
  return result.measurement === null
    ? {
        measurement: null,
        reason:
          "GNU time did not report both usable CPU and resident memory values.",
      }
    : { measurement: result.measurement };
};

const measureResources = async (
  run: BenchmarkRun,
): Promise<ToolBenchmarkReport["resources"]> => {
  const { signal } = run;
  const workload = run.cases[0];
  if (workload === undefined)
    throw new Error("Benchmark produced no workloads.");
  const reason = await gnuTimeUnavailable(signal);
  const unmeasured =
    "CPU time across all workloads and summed process-family peak memory were not measured.";
  if (reason !== undefined)
    return {
      cpu_time_ms: null,
      peak_process_family_memory_bytes: null,
      unmeasured_reason: `${reason} ${unmeasured}`,
      reference: null,
      candidate: null,
    };
  const reference = await measureResourceSample(
    run.reference,
    workload,
    signal,
  );
  const candidate = await measureResourceSample(
    run.candidate,
    workload,
    signal,
  );
  await Promise.all([
    assertPinned(run.reference, signal),
    assertPinned(run.candidate, signal),
  ]);
  signal.throwIfAborted();
  const reasons = [unmeasured];
  if (reference.reason !== undefined)
    reasons.push(`Reference: ${reference.reason}`);
  if (candidate.reason !== undefined)
    reasons.push(`Candidate: ${candidate.reason}`);
  return {
    cpu_time_ms: null,
    peak_process_family_memory_bytes: null,
    unmeasured_reason: reasons.join(" "),
    reference: reference.measurement,
    candidate: candidate.measurement,
  };
};

const measureBenchmark = async (run: BenchmarkRun, repeats: number) => {
  const timing = await measureRounds(run, repeats);
  const resources = await measureResources(run);
  run.signal.throwIfAborted();
  return { ...timing, resources };
};

/** Benchmark reviewed artifacts with equivalent JSON results and alternating run order. */
// oxlint-disable-next-line eslint/max-params -- Public benchmark signature keeps cancellation separate.
export const benchmarkTool = async (
  reference: ReferenceArtifact,
  candidate: Artifact,
  inputs: readonly string[],
  repeats: number,
  signal?: AbortSignal,
): Promise<{ cases: BenchmarkCase[]; report: ToolBenchmarkReport }> => {
  if (inputs.length < 1 || inputs.length > TOOL_BENCHMARK_MAX_INPUTS)
    throw new Error(
      `Benchmark requires 1–${TOOL_BENCHMARK_MAX_INPUTS} inputs.`,
    );
  if (
    !Number.isInteger(repeats) ||
    repeats < 1 ||
    repeats > TOOL_BENCHMARK_MAX_REPEATS
  )
    throw new Error(
      `Benchmark requires 1–${TOOL_BENCHMARK_MAX_REPEATS} warm repeats.`,
    );
  const workloadInputs = Array.from(inputs, (input) =>
    toolInputSchema.parse(input),
  );
  const deadline = AbortSignal.timeout(BENCHMARK_TIMEOUT_MS);
  const control =
    signal === undefined ? deadline : AbortSignal.any([deadline, signal]);
  const referenceArtifact = referencePin(reference);
  // Reject a bad pin before reading or running the candidate.
  await assertPinned(referenceArtifact, control);
  const candidatePath = resolve(candidate.path);
  const candidateArtifact: PinnedArtifact = {
    ...candidate,
    path: candidatePath,
    label: "candidate",
    sha256: await artifactDigest(candidatePath, control),
  };
  const cases: BenchmarkCase[] = [];
  const run: BenchmarkRun = {
    reference: referenceArtifact,
    candidate: candidateArtifact,
    inputs: workloadInputs,
    cases,
    signal: control,
  };
  const { cold, warm, resources } = await measureBenchmark(run, repeats).catch(
    (cause: unknown) => {
      if (deadline.aborted && signal?.aborted !== true)
        throw new Error(
          `Benchmark exceeded ${BENCHMARK_TIMEOUT_MS} ms. Use fewer workloads or repeats.`,
          { cause },
        );
      throw cause;
    },
  );
  const referenceMedian = median(warm.reference_ms);
  const candidateMedian = median(warm.candidate_ms);
  if (referenceMedian <= 0 || candidateMedian <= 0)
    throw new Error(
      "Benchmark elapsed time fell below the timer's measurement resolution.",
    );
  return {
    cases,
    report: {
      speedup: referenceMedian / candidateMedian,
      reference_sha256: referenceArtifact.sha256,
      candidate_sha256: candidateArtifact.sha256,
      cold,
      warm: {
        ...warm,
        repeats,
        reference_median_ms: referenceMedian,
        candidate_median_ms: candidateMedian,
      },
      workloads: workloadInputs.map((input, index) => ({
        case_index: index + 1,
        input_bytes: Buffer.byteLength(input, "utf8"),
        input_sha256: createHash("sha256").update(input).digest("hex"),
      })),
      resources,
    },
  };
};
