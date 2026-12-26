import { z } from "zod";
import { absoluteLocalPathStringSchema as path } from "../localPath.js";
const label = z.string().trim().min(1).max(4000);
const id = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/u);
const argv = z.array(z.string().min(1).max(4096)).min(1).max(64);
export const capabilitySchema = z.strictObject({
  id,
  description: label,
  reference_id: id.optional(),
  language: z.enum(["rust", "javascript"]).default("rust"),
});
export type Capability = z.output<typeof capabilitySchema>;
export const discoverySchema = z.strictObject({
  nodes: z
    .array(
      z.strictObject({
        node_id: z.string(),
        reason: label,
        tools: z.array(capabilitySchema).max(64),
      }),
    )
    .min(1)
    .max(4095),
});
export const designSchema = z.strictObject({
  how_it_works: label,
  interface: label,
  approach: label,
  test_plan: label,
  requires: z.array(capabilitySchema).max(64),
});
const reference = z.strictObject({
  id,
  path,
  sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  language: z.enum(["rust", "javascript"]),
  inputs: z.array(z.string().max(65536)).min(1).max(64),
  research: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("bundle"),
      evidence_bundle: path,
      relationship: label
        .exactOptional()
        .describe(
          "Explicit explanation when this evidence studies an analogue rather than the pinned workload.",
        ),
      evidence_id: z.string().regex(/^ev_[a-f0-9]{64}$/u),
    }),
    z.strictObject({
      kind: z.literal("javascript"),
      input_path: path,
      source_paths: z.array(z.string().min(1)).min(1).max(64).optional(),
    }),
  ]),
});
export const automationSchema = z.strictObject({
  workspace: path,
  agent: z.strictObject({
    command: argv,
    timeout_ms: z.int().positive().max(1800000).default(300000),
  }),
  rea_command: argv.default(["rea", "mcp"]),
  references: z
    .array(reference)
    .max(64)
    .refine(
      (items) => new Set(items.map((i) => i.id)).size === items.length,
      "Reference IDs must be unique.",
    ),
  max_tools: z.int().min(1).max(64).default(16),
  attempts: z.int().min(1).max(10).default(3),
  repeats: z.int().min(1).max(10).default(3),
  min_speedup: z.number().positive().default(1),
  max_cpu_ms: z.number().nonnegative().exactOptional(),
  max_rss_bytes: z.int().positive().exactOptional(),
  max_ms: z.int().positive().max(10000).default(10000),
  max_bytes: z
    .int()
    .positive()
    .max(64 * 1024 * 1024)
    .default(8 * 1024 * 1024),
  trust_generated_code: z.boolean().default(false),
});
export type Automation = z.output<typeof automationSchema>;
export type Reference = z.output<typeof reference>;
