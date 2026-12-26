import { describe, expect, it } from "vitest";

import { defectGroups, defectId, type DefectRow } from "./inventionDefects.js";
import { defectsView, defectsViewSchema } from "./inventionDefectsView.js";

/** An open row of the differential runner for a corpus path. */
const row = (path: string, patch: Partial<DefectRow> = {}): DefectRow => ({
  at: "2026-11-27T10:00:00.000Z",
  id: defectId("diff", path),
  state: "open",
  finder: "diff",
  case: path,
  kind: "output",
  ...patch,
});

const idOf = (path: string): string => defectId("diff", path);

describe("defectsView", () => {
  const lower = { stage: "lower", owner: "1.2", node_id: "1" } as const;

  it("counts the open defects and gives their lines and groups, the largest group first", () => {
    const slow = row("t/x.c", { kind: "timeout" });
    const rows = [slow, row("t/b.c", lower), row("t/a.c", lower)];
    const view = defectsView(defectGroups(rows));
    expect(view).toEqual({
      open: 3,
      lines: [
        `Defect ${idOf("t/a.c")} (diff, output, stage lower, node 1.2): t/a.c`,
        `Defect ${idOf("t/b.c")} (diff, output, stage lower, node 1.2): t/b.c`,
        `Defect ${idOf("t/x.c")} (diff, timeout): t/x.c`,
      ],
      group_count: 2,
      groups: [
        { cases: 2, first: row("t/a.c", lower) },
        { cases: 1, first: slow },
      ],
    });
    expect(defectsViewSchema.parse(view)).toEqual(view);
  });

  it("is empty for no group", () => {
    const view = defectsView([]);
    expect(view).toEqual({ open: 0, lines: [], group_count: 0, groups: [] });
    expect(defectsViewSchema.safeParse(view).success).toBe(true);
  });

  it("holds at most 20 groups and 20 lines and counts all of them", () => {
    const rows = Array.from({ length: 30 }, (_, at) =>
      row(`c${at}.c`, { stage: `s${at}` }),
    );
    const view = defectsView(defectGroups(rows));
    expect(view.open).toBe(30);
    expect(view.group_count).toBe(30);
    expect(view.groups).toHaveLength(20);
    expect(view.lines).toHaveLength(21);
    expect(view.lines.at(-1)).toBe("... and 10 more open defects");
    expect(defectsViewSchema.safeParse(view).success).toBe(true);
  });

  it("has a strict schema", () => {
    const view = defectsView(defectGroups([row("a.c", lower)]));
    const more = { ...view, closed: 4 };
    expect(defectsViewSchema.safeParse(more).success).toBe(false);
  });
});
