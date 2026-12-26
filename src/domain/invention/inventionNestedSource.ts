import { posix } from "node:path";
import { z } from "zod";

// This file may import only zod and node:path. inventionExistingSource.ts takes the schema below
// as a member of its union and inventionLedger.ts imports that file, so an import of the ledger
// (or of anything that imports it) here would be a cycle.

/** The runners a nested invention may name; the same list as the invent request. */
export const NESTED_RUNNERS = [
  "node",
  "python",
  "c",
  "kernel",
  "kernel64",
] as const;

/** One of {@link NESTED_RUNNERS}. */
export type NestedRunnerKind = (typeof NESTED_RUNNERS)[number];

const text = (max: number) =>
  z.string().max(max).regex(/\S/u, "must contain non-whitespace text");

// The rule of `relativePath` in inventionExistingSource.ts and nothing stricter: the schema
// is persisted, so the strict rules of nestedPathProblem run only where a new decision arrives.
const relativePath = text(1024).refine(
  (path) => !path.startsWith("/") && !path.split("/").includes(".."),
  "must be a relative path inside the project",
);

/** A nested invention: a folder inside the workspace that holds a subsystem with its own ledger. */
export const inventionNestedSourceSchema = z.strictObject({
  kind: z.literal("invention"),
  path: relativePath,
  runner: z.enum(NESTED_RUNNERS).exactOptional(),
});

/** Inferred type of {@link inventionNestedSourceSchema}. */
export type InventionNestedSource = z.infer<typeof inventionNestedSourceSchema>;

/** The folder a nested path names: posix-normalized (so with no leading `./`) and with no trailing slash; `.` is the workspace itself. */
export const nestedFolder = (path: string): string => {
  const folder = posix.normalize(path);
  return folder.length > 1 && folder.endsWith("/")
    ? folder.slice(0, -1)
    : folder;
};

const RESERVED_SEGMENTS = ["build", "dist", "coverage", "node_modules"];

/**
 * Why a folder cannot hold a nested invention, as one sentence, or undefined when it can. Refused:
 * the workspace itself, an absolute path, a path that leaves the workspace, a segment that starts
 * with a dot, and the segments source scans skip or git ignores.
 */
export const nestedPathProblem = (path: string): string | undefined => {
  const folder = nestedFolder(path);
  if (folder === ".")
    return `A nested invention needs a folder of its own, but "${path}" is the workspace itself.`;
  if (folder.startsWith("/"))
    return `The folder of a nested invention must be a relative path inside the workspace, but "${path}" is absolute.`;
  if (folder === ".." || folder.startsWith("../"))
    return `The folder of a nested invention must lie inside the workspace, but "${path}" leads out of it.`;
  const segments = folder.split("/");
  const hidden = segments.find((segment) => segment.startsWith("."));
  if (hidden !== undefined)
    return `The folder of a nested invention cannot have a segment that starts with a dot, but "${path}" has "${hidden}".`;
  const reserved = segments.find((name) => RESERVED_SEGMENTS.includes(name));
  return reserved === undefined
    ? undefined
    : `The folder of a nested invention cannot have one of the segments ${RESERVED_SEGMENTS.join(", ")}, but "${path}" has "${reserved}".`;
};
