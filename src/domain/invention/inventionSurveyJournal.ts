import { z } from "zod";

import { inventionNodeIdSchema } from "./inventionLedger.js";
import {
  siteFields,
  unconfirmedSchema,
} from "./inventionMaintenanceResults.js";

/** One node's mutation survey result, as journaled in `.ia/survey.jsonl`. */
export const inventionSurveyRowSchema = z.strictObject({
  node_id: inventionNodeIdSchema,
  build_id: z.int().min(1),
  at: z.iso.datetime({ offset: true }),
  mutants: z.int().min(0),
  killed: z.int().min(0),
  score: z.number().min(0).max(1),
  weak: z.boolean(),
  survivors: z
    .array(
      z.strictObject({
        file: z.string().min(1).max(1024),
        line: z.int().min(1),
        operator: z.string().min(1).max(64),
        ...siteFields,
      }),
    )
    .exactOptional(),
  unconfirmed: z.array(unconfirmedSchema).exactOptional(),
});

/** Inferred type of {@link inventionSurveyRowSchema}. */
export type InventionSurveyRow = z.infer<typeof inventionSurveyRowSchema>;

/** The last row for each node and build, in order of first appearance. */
export const latestRows = (
  rows: readonly InventionSurveyRow[],
): InventionSurveyRow[] => {
  const latest = new Map<string, InventionSurveyRow>();
  for (const row of rows) latest.set(`${row.node_id}#${row.build_id}`, row);
  return [...latest.values()];
};
