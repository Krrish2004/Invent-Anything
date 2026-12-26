import { automationSchema } from "./toolAutomation.js";
import { toolBenchmarkReportSchema } from "./toolBenchmark.js";
import { z } from "zod";
import { absoluteLocalPathStringSchema } from "../localPath.js";

export const toolIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/u);
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const text = z.string().min(1).max(4000).regex(/\S/u);
const language = z.enum(["rust", "javascript"]);
const identity = { id: toolIdSchema, description: text, language };
const limits = {
  max_ms: z.int().positive().max(10000),
  max_bytes: z
    .int()
    .positive()
    .max(64 * 1024 * 1024),
};
const evidence = {
  source_sha256: digest,
  evidence_ids: z.array(z.string().regex(/^ev_[a-f0-9]{64}$/u)).min(1),
};
export const toolRecordSchema = z.strictObject({
  ...identity,
  ...limits,
  ...evidence,
  artifact_sha256: digest,
  artifact_bytes: z.int().positive(),
  case_count: z.int().positive(),
  worst_ms: z.number().nonnegative(),
  benchmark: toolBenchmarkReportSchema.exactOptional(),
});
export type ToolRecord = z.output<typeof toolRecordSchema>;
export const toolInputSchema = z.string().max(65536);
const cases = z
  .array(
    z.strictObject({
      input: toolInputSchema,
      expected: z
        .unknown()
        .refine((value) => value !== undefined, "Supply expected JSON"),
    }),
  )
  .min(1)
  .max(64);
export const toolSpecSchema = z.strictObject({
  ...identity,
  ...limits,
  ...evidence,
  cases,
});
export type ToolSpec = z.output<typeof toolSpecSchema>;
const workspace = absoluteLocalPathStringSchema;
export const toolPlanSchema = z.strictObject({
  workspace,
  tools: z
    .array(
      z.strictObject({
        ...identity,
        language: language.default("rust"),
        reference: text,
        depends_on: z.array(toolIdSchema).max(64).default([]),
      }),
    )
    .min(1)
    .max(64),
});
export type ToolPlan = z.output<typeof toolPlanSchema>;
export const toolCreatorInputSchema = z.strictObject({
  action: z.enum(["list", "plan", "create", "publish", "run", "automate"]),
  automation: automationSchema
    .exactOptional()
    .describe(
      "For automate: architecture-first workspace, trusted agent argv, pinned reference workloads, retry and performance budgets. Execution requires apply and trust_generated_code.",
    ),
  plan: toolPlanSchema
    .exactOptional()
    .describe(
      "For plan or create, supply the parent workspace and required capabilities with reference tools and dependencies.",
    ),
  publish: z
    .strictObject({
      workspace,
      ...identity,
      ...limits,
      source: z.string().min(1).max(1024),
      source_sha256: digest,
      cases,
      evidence_bundle: workspace,
    })
    .exactOptional()
    .describe(
      "Verified tool project, relative source file, its approved hash, REA bundle, expected outputs and resource ceilings.",
    ),
  id: toolIdSchema.exactOptional(),
  input: toolInputSchema.exactOptional(),
  apply: z
    .boolean()
    .default(false)
    .describe(
      "Required to create child projects, compile and publish reviewed code, or execute a registered tool.",
    ),
});
export type ToolCreatorInput = z.output<typeof toolCreatorInputSchema>;
