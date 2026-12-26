import { z } from "zod";
import { inventionNestedSourceSchema } from "./inventionNestedSource.js";

const text = (max: number) =>
  z.string().max(max).regex(/\S/u, "must contain non-whitespace text");

const relativePath = text(1024).refine(
  (path) => !path.startsWith("/") && !path.split("/").includes(".."),
  "must be a relative path inside the project",
);

/** Existing software that does a node's job, pinned instead of built. */
export const inventionExistingSourceSchema = z.discriminatedUnion("kind", [
  inventionNestedSourceSchema,
  z.strictObject({
    kind: z.literal("package"),
    ecosystem: z.enum(["npm", "pypi", "crates", "go", "maven", "apt", "dnf"]),
    name: text(214),
    version: text(128),
  }),
  z.strictObject({
    kind: z.literal("git"),
    url: text(1024),
    rev: z.string().regex(/^[0-9a-f]{40}$/u),
    path: relativePath.exactOptional(),
  }),
  z.strictObject({
    kind: z.literal("tool"),
    name: text(214),
    version_command: z.array(z.string().min(1).max(1024)).min(1).max(16),
    version: text(128),
  }),
  z.strictObject({
    kind: z.literal("image"),
    ref: text(1024),
    digest: z.string().regex(/^sha256:[0-9a-f]{64}$/u),
  }),
  z.strictObject({
    kind: z.literal("file"),
    path: relativePath,
    sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  }),
]);

/** Inferred type of {@link inventionExistingSourceSchema}. */
export type InventionExistingSource = z.infer<
  typeof inventionExistingSourceSchema
>;
