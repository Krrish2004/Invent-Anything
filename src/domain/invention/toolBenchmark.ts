import { z } from "zod";

export const TOOL_BENCHMARK_MAX_INPUTS = 64;
export const TOOL_BENCHMARK_MAX_REPEATS = 10;

const sha256 = z.string().regex(/^[0-9a-f]{64}$/u);
const milliseconds = z.number().positive();
const samples = z.strictObject({
  reference_ms: z.array(milliseconds),
  candidate_ms: z.array(milliseconds),
});

const toolResourceMeasurementSchema = z.strictObject({
  cpu_ms: z
    .number()
    .nonnegative()
    .describe("GNU time user plus system CPU time for the first workload."),
  max_rss_bytes: z
    .int()
    .positive()
    .describe(
      "GNU time maximum resident set size for the first workload, without summing concurrent process memory.",
    ),
});
export type ToolResourceMeasurement = z.output<
  typeof toolResourceMeasurementSchema
>;

/** Wall-clock measurements of equivalent, paired tool invocations. */
export const toolBenchmarkReportSchema = z.strictObject({
  speedup: z
    .number()
    .positive()
    .describe(
      "Reference warm median elapsed time divided by the candidate warm median.",
    ),
  reference_sha256: sha256,
  candidate_sha256: sha256,
  cold: samples.describe(
    "First measured pair per workload, in workload order, with no host cache flush.",
  ),
  warm: samples
    .extend({
      repeats: z.int().min(1).max(TOOL_BENCHMARK_MAX_REPEATS),
      reference_median_ms: milliseconds,
      candidate_median_ms: milliseconds,
    })
    .describe(
      "Repeated fresh-process measurements in round-major, workload-minor order.",
    ),
  workloads: z
    .array(
      z.strictObject({
        case_index: z.int().min(1),
        input_bytes: z.int().nonnegative(),
        input_sha256: sha256,
      }),
    )
    .min(1)
    .max(TOOL_BENCHMARK_MAX_INPUTS),
  resources: z.strictObject({
    cpu_time_ms: z.null(),
    peak_process_family_memory_bytes: z.null(),
    unmeasured_reason: z.string().min(1),
    reference: toolResourceMeasurementSchema.nullable().exactOptional(),
    candidate: toolResourceMeasurementSchema.nullable().exactOptional(),
  }),
});

export type ToolBenchmarkReport = z.output<typeof toolBenchmarkReportSchema>;
