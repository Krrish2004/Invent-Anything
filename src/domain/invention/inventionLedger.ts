import { z } from "zod";
import { absoluteLocalPathStringSchema } from "../localPath.js";
import { inventionExistingSourceSchema } from "./inventionExistingSource.js";
import { inventionTestCommandSchema } from "./inventionTestCommand.js";

/** Maximum lines of code one buildable node may hold. */
export const INVENTION_NODE_LOC_LIMIT = 120;
/** Line count above which a build's files are refused; between the limit and this is a spill. */
export const INVENTION_NODE_LOC_SPILL_LIMIT = 2 * INVENTION_NODE_LOC_LIMIT;
/** Maximum depth of the decomposition tree below the root. */
export const INVENTION_MAX_DEPTH = 24;
/** Maximum number of nodes in one ledger. */
export const INVENTION_MAX_NODES = 4095;
/** Maximum nodes one decision may depend on; a composition root imports many leaves. */
export const INVENTION_MAX_DEPENDENCIES = 64;
/** Maximum planned files on one buildable decision, as many as a build may record. */
export const INVENTION_MAX_LEAF_FILES = 64;
export const INVENTION_MAX_BUILD_TEST_FILES = 2048;
/** Node id of the tree root. */
export const INVENTION_ROOT_ID = "1";
/** Format tag written into every ledger file. */
export const INVENTION_LEDGER_FORMAT = "rea.invention-ledger";

/** Bounded text that must contain a non-whitespace character. */
export const inventionText = (maximum: number) =>
  z.string().max(maximum).regex(/\S/u, "must contain non-whitespace text");

/** Dotted path of 1s and 2s from the root, for example `1.2.1`. */
export const inventionNodeIdSchema = z.string().regex(/^1(?:\.[12]){0,24}$/u);

/** One cited basis for a claim. */
export const inventionSourceSchema = z.strictObject({
  basis: z.enum(["observed", "derived", "inferred"]),
  reference: inventionText(2000),
  evidence_id: z
    .string()
    .regex(/^ev_[a-f0-9]{64}$/u)
    .exactOptional(),
});

/** One to 32 cited sources. */
export const inventionSourcesSchema = z
  .array(inventionSourceSchema)
  .min(1)
  .max(32);

/** What a node's subject is and does, with its sources. */
export const inventionKnowledgeSchema = z.strictObject({
  what_it_is: inventionText(4000),
  what_it_does: inventionText(4000),
  how_it_works: inventionText(4000).exactOptional(),
  sources: inventionSourcesSchema,
});

/** The decision recorded for a node. */
export const inventionDecisionSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("split"),
    glue: inventionText(4000),
    depends_on: z
      .array(inventionNodeIdSchema)
      .max(INVENTION_MAX_DEPENDENCIES)
      .exactOptional(),
    integration: z.enum(["none", "tests"]).exactOptional(),
    test_command: inventionTestCommandSchema.exactOptional(),
  }),
  z.strictObject({
    kind: z.literal("atomic_fact"),
    statement: inventionText(4000),
    sources: inventionSourcesSchema,
  }),
  z.strictObject({
    kind: z.literal("buildable"),
    interface: inventionText(4000),
    approach: inventionText(4000),
    test_plan: inventionText(4000),
    estimated_loc: z.int().min(1).max(INVENTION_NODE_LOC_LIMIT),
    depends_on: z.array(inventionNodeIdSchema).max(INVENTION_MAX_DEPENDENCIES),
    files: z
      .array(inventionText(1024))
      .min(1)
      .max(INVENTION_MAX_LEAF_FILES)
      .exactOptional(),
    prior_art: inventionText(2000).exactOptional(),
    test_command: inventionTestCommandSchema.exactOptional(),
    reuses: z
      .strictObject({
        catalog: inventionText(1024),
        entry_id: z.string().regex(/^[0-9a-f]{64}$/u),
      })
      .exactOptional(),
    mounts: z
      .strictObject({
        workspace: absoluteLocalPathStringSchema,
        node_id: inventionNodeIdSchema,
        digest: z.string().regex(/^[0-9a-f]{64}$/u),
      })
      .exactOptional(),
    existing: z
      .strictObject({
        source: inventionExistingSourceSchema,
        license: inventionText(200).exactOptional(),
      })
      .exactOptional(),
  }),
  z.strictObject({
    kind: z.literal("blocked"),
    constraint: inventionText(4000),
    unblock_condition: inventionText(4000).nullable(),
    invariant: z.boolean().exactOptional(),
    best_achievable: inventionText(4000).exactOptional(),
  }),
]);

/** One file produced by a build. */
export const inventionBuildFileSchema = z.strictObject({
  path: inventionText(1024),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  loc: z.int().min(0),
  measure: z.enum(["whole", "diff"]).exactOptional(),
});

/** The recorded outcome of building one node. */
export const inventionBuildSchema = z.strictObject({
  build_id: z.int().min(1),
  passed: z.boolean(),
  attempts: z.int().min(1),
  files: z.array(inventionBuildFileSchema).max(INVENTION_MAX_LEAF_FILES),
  test_files: z
    .array(inventionBuildFileSchema)
    .max(INVENTION_MAX_BUILD_TEST_FILES),
  loc: z.int().min(0),
  test_command: z.array(z.string().min(1)).min(1).max(2048),
  exit_code: z.int().nullable(),
  duration_ms: z.int().min(0),
  batched: z.literal(true).exactOptional(),
  // Two children plus every dependency.
  upstream_build_ids: z
    .array(z.int().min(1).nullable())
    .max(INVENTION_MAX_DEPENDENCIES + 2),
  interface_digest: z
    .string()
    .regex(/^[a-f0-9]{64}$/u)
    .exactOptional(),
  interface_id: z.int().min(1).exactOptional(),
  reused_from: z
    .string()
    .regex(/^[0-9a-f]{64}$/u)
    .exactOptional(),
  mounted_from: z
    .strictObject({
      workspace: absoluteLocalPathStringSchema,
      node_id: inventionNodeIdSchema,
    })
    .exactOptional(),
  pin: z
    .strictObject({
      digest: z.string().regex(/^[0-9a-f]{64}$/u),
      detail: inventionText(1000),
    })
    .exactOptional(),
  mutation: z
    .strictObject({
      mutants: z.int().min(0),
      killed: z.int().min(0),
      ignored: z.int().min(0).exactOptional(),
    })
    .refine((value) => value.killed <= value.mutants, {
      message: "killed cannot exceed mutants",
    })
    .exactOptional(),
});

/** One node of the decomposition tree. */
export const inventionNodeSchema = z.strictObject({
  node_id: inventionNodeIdSchema,
  title: inventionText(200),
  goal: inventionText(4000),
  knowledge: inventionKnowledgeSchema.nullable(),
  decision: inventionDecisionSchema.nullable(),
  build: inventionBuildSchema.nullable(),
});

/** The whole persisted invention ledger. */
export const inventionLedgerSchema = z.strictObject({
  format: z.literal(INVENTION_LEDGER_FORMAT),
  version: z.literal(1),
  name: inventionText(200),
  revision: z.int().min(1),
  architecture_first: z.literal(true).exactOptional(),
  base_commit: z
    .string()
    .regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u)
    .exactOptional(),
  nodes: z.record(inventionNodeIdSchema, inventionNodeSchema),
});

/** Inferred type of {@link inventionKnowledgeSchema}. */
export type InventionKnowledge = z.infer<typeof inventionKnowledgeSchema>;
/** Inferred type of {@link inventionDecisionSchema}. */
export type InventionDecision = z.infer<typeof inventionDecisionSchema>;
/** Inferred type of {@link inventionBuildFileSchema}. */
export type InventionBuildFile = z.infer<typeof inventionBuildFileSchema>;
/** Inferred type of {@link inventionBuildSchema}. */
export type InventionBuild = z.infer<typeof inventionBuildSchema>;
/** Inferred type of {@link inventionNodeSchema}. */
export type InventionNode = z.infer<typeof inventionNodeSchema>;
/** Inferred type of {@link inventionLedgerSchema}. */
export type InventionLedger = z.infer<typeof inventionLedgerSchema>;
