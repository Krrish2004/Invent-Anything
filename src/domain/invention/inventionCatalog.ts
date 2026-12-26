import { createHash } from "node:crypto";
import { z } from "zod";
import { offsetDateTimeSchema } from "../offsetDateTime.js";
import {
  inventionBuildFileSchema,
  inventionBuildSchema,
  inventionText,
} from "./inventionLedger.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { inventionStatuses } from "./inventionStatus.js";
import { preOrder } from "./inventionTreeShape.js";

/**
 * One published buildable leaf. Lines written by older versions still parse:
 * they hold at most 64 command words and, for existing software, no files.
 */
export const inventionCatalogEntrySchema = z.strictObject({
  entry_id: z.string().regex(/^[0-9a-f]{64}$/u),
  invention: inventionText(200),
  node_id: z.string(),
  title: inventionText(200),
  goal: inventionText(4000),
  interface: inventionText(4000),
  files: z
    .array(
      z.strictObject({
        path: inventionBuildFileSchema.shape.path,
        sha256: inventionBuildFileSchema.shape.sha256,
        loc: inventionBuildFileSchema.shape.loc,
      }),
    )
    .max(64),
  // The build's own limit, 2048 words: no recorded command is too long.
  test_command: inventionBuildSchema.shape.test_command,
  workspace: z.string(),
  published_at: offsetDateTimeSchema,
});

/** Inferred type of {@link inventionCatalogEntrySchema}. */
export type InventionCatalogEntry = z.output<
  typeof inventionCatalogEntrySchema
>;

const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

const entryOf = (
  ledger: InventionLedger,
  node: InventionNode,
  workspace: string,
  at: string,
): InventionCatalogEntry[] => {
  const { decision, build } = node;
  if (decision?.kind !== "buildable" || build?.passed !== true) return [];
  // A leaf that pins existing software has no files for others to reuse.
  if (build.files.length === 0) return [];
  const files = build.files.map(({ path, sha256: digest, loc }) => ({
    path,
    sha256: digest,
    loc,
  }));
  const joined = files.map((file) => file.sha256).join(",");
  return [
    {
      entry_id: sha256(`${workspace}\n${node.node_id}\n${joined}`),
      invention: ledger.name,
      node_id: node.node_id,
      title: node.title,
      goal: node.goal,
      interface: decision.interface,
      files,
      test_command: build.test_command,
      workspace,
      published_at: at,
    },
  ];
};

/**
 * Entries for every complete buildable leaf whose passing build recorded at
 * least one file, in pre-order. Left out: a leaf that is not complete in the
 * ledger (it needs knowledge, waits for a dependency or was built against an
 * older one) and a leaf with no files (existing software). Whether the files
 * still measure the same on disk is for the caller to check.
 * `entry_id` hashes `workspace\nnode_id\nfile sha256s joined by commas`.
 */
export const catalogEntries = (
  ledger: InventionLedger,
  workspace: string,
  at: string,
): InventionCatalogEntry[] => {
  const statuses = inventionStatuses(ledger);
  return preOrder(ledger.nodes)
    .filter((id) => statuses.get(id) === "complete")
    .flatMap((id) =>
      entryOf(ledger, ledger.nodes[id] as InventionNode, workspace, at),
    );
};

const tokensOf = (text: string): Set<string> =>
  new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/u)
      .filter((token) => token.length >= 2),
  );

const compare = (a: string, b: string): number =>
  a === b ? 0 : a < b ? -1 : 1;

const overlap = (query: Set<string>, text: string): number => {
  const tokens = tokensOf(text);
  return [...query].filter((token) => tokens.has(token)).length;
};

/** Entries matching the query, best first: 3 x title, 2 x interface, 1 x goal overlap; ties by latest publication, then id. */
export const searchCatalog = (
  entries: readonly InventionCatalogEntry[],
  query: string,
  limit: number,
): InventionCatalogEntry[] => {
  const words = tokensOf(query);
  const latest = new Map<string, InventionCatalogEntry>();
  for (const entry of entries) {
    const kept = latest.get(entry.entry_id);
    if (kept === undefined || entry.published_at > kept.published_at)
      latest.set(entry.entry_id, entry);
  }
  return [...latest.values()]
    .map((entry) => ({
      entry,
      score:
        3 * overlap(words, entry.title) +
        2 * overlap(words, entry.interface) +
        overlap(words, entry.goal),
    }))
    .filter(({ score }) => score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        compare(b.entry.published_at, a.entry.published_at) ||
        compare(a.entry.entry_id, b.entry.entry_id),
    )
    .slice(0, Math.max(0, limit))
    .map(({ entry }) => entry);
};
