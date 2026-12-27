import { z } from "zod";
import { toolRecordSchema } from "../domain/invention/toolCreator.js";

const bytes = z.int().nonnegative();
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const source = {
  identifier: z.string(),
  source_url: z.string(),
  torrent_url: z.string(),
};
const info_hash = z.string().regex(/^[0-9a-f]{40}$/);
export const torrentFindResult = z.strictObject({
  query: z.string(),
  total: bytes,
  results: z.array(
    z.strictObject({
      ...source,
      title: z.string().optional(),
      item_size: bytes.optional(),
      licenseurl: z.string().optional(),
    }),
  ),
});
const transfer = {
  ...source,
  workspace: z.string(),
  max_bytes: bytes,
  timeout_seconds: bytes,
  transport: z.literal("https-web-seed"),
};
export const torrentDownloadResult = z
  .union([
    z.strictObject({ ...transfer, preview: z.literal(true) }),
    z.strictObject({
      ...transfer,
      preview: z.literal(true),
      info_hash,
      total_bytes: bytes,
      entries: z.array(
        z.strictObject({ name: z.string(), bytes, padding: z.boolean() }),
      ),
    }),
    z.strictObject({
      ...transfer,
      preview: z.literal(false),
      directory: z.string(),
      info_hash,
      verified_bytes: bytes,
      files: z.array(
        z.strictObject({ path: z.string(), url: z.string(), bytes, sha256 }),
      ),
    }),
  ])
  .meta({ type: "object" });
export const publishedToolResult = z.strictObject({
  output: z.unknown(),
  elapsed_ms: z.number().nonnegative(),
});
export const toolCreatorResult = z
  .union([
    z.strictObject({
      tools: z.array(toolRecordSchema),
      problems: z.array(z.string()).optional(),
    }),
    z.strictObject({ installed: toolRecordSchema }),
    publishedToolResult,
    z.strictObject({
      parent_revision: bytes,
      applied: z.boolean(),
      projects: z.array(
        z.looseObject({ id: z.string(), workspace: z.string() }),
      ),
      reuse: z.array(toolRecordSchema),
      next: z.string(),
    }),
    z.looseObject({
      preview: z.literal(true),
      revision: bytes,
      agent: z.string(),
      references: z.array(z.string()),
      max_tools: bytes,
      attempts: bytes,
      warning: z.string(),
    }),
    z.looseObject({
      scope: z.literal("toolset"),
      status: z.enum(["complete", "blocked"]),
      directory: z.string(),
      next: z.string(),
      completed: z.array(toolRecordSchema),
      reused: z.array(z.string()),
      missing: z.array(z.string()),
    }),
  ])
  .meta({ type: "object" });
