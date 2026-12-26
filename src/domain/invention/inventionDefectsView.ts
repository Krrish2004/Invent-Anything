import { z } from "zod";

import {
  defectLines,
  defectRowSchema,
  type DefectGroup,
} from "./inventionDefects.js";

/** The `defects` view of `inspect_invention`: the open defects of `.ia/defects.jsonl` as lines and as groups. */

/** The most groups one view holds. */
const GROUPS_MAX = 20;

/** What the view returns. */
export const defectsViewSchema = z.strictObject({
  /** How many defects are open. */
  open: z.int().min(0),
  /** One line per open defect, the largest group first, cut as `defectLines` cuts. */
  lines: z.array(z.string()),
  /** How many groups the open defects fall into; `groups` holds the largest of them. */
  group_count: z.int().min(0),
  groups: z.array(
    z.strictObject({
      /** How many open defects the group has. */
      cases: z.int().min(1),
      /** The case that stands for the group. Its row holds the finder, the kind, the stage, the owner, the node and the command that runs it alone. */
      first: defectRowSchema,
    }),
  ),
});

/** Inferred type of {@link defectsViewSchema}. */
export type DefectsView = z.infer<typeof defectsViewSchema>;

/** The view of the groups that `defectGroups` gives. */
export const defectsView = (groups: readonly DefectGroup[]): DefectsView => {
  const open = groups.flatMap((group) => group.cases);
  const largest = groups.slice(0, GROUPS_MAX);
  const shown = largest.flatMap((group) => {
    const first = group.cases[0];
    return first === undefined ? [] : [{ cases: group.cases.length, first }];
  });
  return {
    open: open.length,
    lines: defectLines(open),
    group_count: groups.length,
    groups: shown,
  };
};
