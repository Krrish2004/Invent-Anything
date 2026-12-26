import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  DEFECT_FINDERS,
  DEFECT_KINDS,
  DEFECT_STATES,
  cutDefectText,
  defectGroups,
  defectId,
  defectLines,
  defectRowSchema,
  foldDefects,
  openDefects,
  parseDefectRows,
  settledRow,
  type DefectRow,
} from "./inventionDefects.js";

const AT = "2026-11-27T10:00:00.000Z";
const LATER = "2026-11-27T11:00:00.000Z";

/** An open row of a corpus path with its real id; the finder is the differential runner unless the patch names one. */
const row = (path: string, patch: Partial<DefectRow> = {}): DefectRow => {
  const finder = patch.finder ?? "diff";
  return {
    at: AT,
    id: defectId(finder, path),
    state: "open",
    finder,
    case: path,
    kind: "output",
    ...patch,
  };
};

const names = (rows: readonly DefectRow[]): string[] =>
  rows.map((each) => each.case);

/** Whether a value is a row. */
const fits = (candidate: unknown): boolean =>
  defectRowSchema.safeParse(candidate).success;

describe("defectRowSchema", () => {
  it("accepts a bare row and a row with every optional field", () => {
    const bare = row("corpus/a.c");
    const full = row("corpus/a.c", {
      reason: "first difference at line 3",
      stage: "lower",
      owner: "1.2.1",
      node_id: "1",
      command: ["rea", "invention-diff", "--corpus", "corpus/a.c"],
      input: "corpus/regressions/seed-7.c",
      reduced: "corpus/regressions/seed-7.min.c",
      note: "seen twice",
    });
    expect(defectRowSchema.parse(bare)).toEqual(bare);
    expect(defectRowSchema.parse(full)).toEqual(full);
  });

  it("takes every finder, kind and state that the lists name", () => {
    for (const finder of DEFECT_FINDERS)
      expect(fits(row("a.c", { finder }))).toBe(true);
    for (const kind of DEFECT_KINDS)
      expect(fits(row("a.c", { kind }))).toBe(true);
    for (const state of DEFECT_STATES)
      expect(fits(row("a.c", { state }))).toBe(true);
  });

  it.each([
    { at: "yesterday" },
    { id: "ABCDEF0123456789" },
    { id: "abc" },
    { state: "fixed" },
    { finder: "lint" },
    { case: "   " },
    { case: "x".repeat(1025) },
    { kind: "crash" },
    { reason: "x".repeat(401) },
    { stage: "s".repeat(65) },
    { owner: "2" },
    { node_id: "1.3" },
    { command: [] },
    { command: [""] },
    { input: "x".repeat(1025) },
    { reduced: "x".repeat(1025) },
    { note: "x".repeat(401) },
    { extra: true },
  ])("refuses %j", (patch) => {
    expect(fits({ ...row("corpus/a.c"), ...patch })).toBe(false);
  });
});

describe("defectId", () => {
  it("is the first 16 hex digits of the sha256 of the finder and the case as a JSON pair", () => {
    const hash = createHash("sha256").update('["diff","corpus/a.c"]');
    const digest = hash.digest("hex");
    expect(defectId("diff", "corpus/a.c")).toBe(digest.slice(0, 16));
    expect(defectId("diff", "corpus/a.c")).toMatch(/^[0-9a-f]{16}$/u);
  });

  it("is stable, differs by finder and by case, and does not run the two together", () => {
    const ids = [
      defectId("diff", "corpus/a.c"),
      defectId("fuzz", "corpus/a.c"),
      defectId("diff", "corpus/b.c"),
      defectId("dif", "fcorpus/a.c"),
    ];
    expect(new Set(ids).size).toBe(4);
    expect(defectId("fuzz", "seed 7")).toBe(defectId("fuzz", "seed 7"));
  });
});

describe("parseDefectRows", () => {
  const line = (patch: object = {}) =>
    JSON.stringify({ ...row("corpus/a.c"), ...patch });

  it("reads rows in order, passes over blank lines and reads no text as no rows", () => {
    const text = `${line()}\n\n${line({ state: "closed" })}\n`;
    expect(parseDefectRows(text)).toEqual({
      rows: [row("corpus/a.c"), row("corpus/a.c", { state: "closed" })],
      skipped: [],
    });
    expect(parseDefectRows("")).toEqual({ rows: [], skipped: [] });
  });

  it("skips and reports a torn line and a line of another shape", () => {
    const lines = [line(), '{"at":"2026', line({ owner: "9" }), line()];
    const { rows, skipped } = parseDefectRows(lines.join("\n"));
    expect(rows).toHaveLength(2);
    expect(skipped.map((each) => each.line)).toEqual([2, 3]);
    expect(skipped[0]?.reason).toContain("not valid JSON");
    expect(skipped[1]?.reason).toContain('row schema at "owner"');
  });

  it("drops the keys it does not know, so a newer row still loads", () => {
    const { rows, skipped } = parseDefectRows(line({ severity: 3 }));
    expect(skipped).toEqual([]);
    expect(rows).toEqual([row("corpus/a.c")]);
  });
});

describe("foldDefects and openDefects", () => {
  it("keep the latest row of each defect, in the order the ids first appear", () => {
    const first = row("a.c");
    const other = row("b.c");
    const repaired = settledRow(first, "repaired", LATER);
    expect(foldDefects([first, other, repaired])).toEqual([repaired, other]);
    expect(openDefects([first, other, repaired])).toEqual([other]);
    expect(foldDefects([])).toEqual([]);
  });

  it("count a defect that was repaired and fails again as open", () => {
    const first = row("a.c");
    const repaired = settledRow(first, "repaired", LATER);
    const again = { ...first, at: "2026-11-27T12:00:00.000Z" };
    const rows = [first, row("b.c"), repaired, again];
    expect(foldDefects(rows)).toEqual([again, row("b.c")]);
    expect(names(openDefects(rows))).toEqual(["a.c", "b.c"]);
  });

  it("count no refused and no closed defect as open", () => {
    const refused = settledRow(row("a.c"), "refused", LATER);
    const closed = settledRow(row("b.c"), "closed", LATER);
    const rows = [row("a.c"), row("b.c"), refused, closed];
    expect(foldDefects(rows)).toEqual([refused, closed]);
    expect(openDefects(rows)).toEqual([]);
  });
});

describe("settledRow", () => {
  it("gives the same defect with the new state and time", () => {
    const open = row("a.c", { stage: "lower", owner: "1.2" });
    expect(settledRow(open, "refused", LATER)).toEqual({
      ...open,
      state: "refused",
      at: LATER,
    });
  });

  it("replaces the note when one is given and keeps the old one otherwise", () => {
    const noted = row("a.c", { note: "found by hand" });
    const kept = settledRow(noted, "closed", LATER);
    const replaced = settledRow(noted, "closed", LATER, "passes now");
    const bare = settledRow(row("a.c"), "closed", LATER);
    expect(kept.note).toBe("found by hand");
    expect(replaced.note).toBe("passes now");
    expect(bare).not.toHaveProperty("note");
  });

  it("cuts a long note to what a row holds", () => {
    const settled = settledRow(row("a.c"), "refused", LATER, "n".repeat(500));
    expect(settled.note).toHaveLength(400);
    expect(fits(settled)).toBe(true);
  });
});

describe("cutDefectText", () => {
  it("keeps 400 characters and cuts a longer text with an ellipsis", () => {
    expect(cutDefectText("r".repeat(400))).toBe("r".repeat(400));
    expect(cutDefectText("r".repeat(401))).toBe(`${"r".repeat(399)}…`);
  });
});

describe("defectGroups", () => {
  const staged = { stage: "lower", owner: "1.2", node_id: "1" } as const;

  it("makes one group per finder, node, stage, kind and owner, the largest first", () => {
    const groups = defectGroups([
      row("t/long-name.c", staged),
      row("u/x.c", { kind: "timeout", node_id: "1" }),
      row("t/b.c", staged),
      row("seed 12", { finder: "fuzz", kind: "exit" }),
      row("t/a.c", staged),
      row("seed 7", { finder: "fuzz", kind: "exit" }),
    ]);
    expect(groups.map((group) => names(group.cases))).toEqual([
      ["t/a.c", "t/b.c", "t/long-name.c"],
      ["seed 7", "seed 12"],
      ["u/x.c"],
    ]);
    expect(groups[0]).toMatchObject({
      finder: "diff",
      kind: "output",
      ...staged,
    });
    expect(groups[1]).toMatchObject({ finder: "fuzz", kind: "exit" });
    expect(groups[1]).not.toHaveProperty("stage");
    expect(groups[1]).not.toHaveProperty("owner");
    expect(groups[1]).not.toHaveProperty("node_id");
    expect(new Set(groups.map((group) => group.key)).size).toBe(3);
  });

  it("puts the case with the shortest name first, then by code point", () => {
    const open = [row("dir/bb.c"), row("z.c"), row("dir/ab.c"), row("a.c")];
    const [group] = defectGroups(open);
    expect(names(group?.cases ?? [])).toEqual([
      "a.c",
      "z.c",
      "dir/ab.c",
      "dir/bb.c",
    ]);
  });

  it("splits on each part of the key and orders groups of one size by it", () => {
    const groups = defectGroups([
      row("a.c", { node_id: "1" }),
      row("b.c"),
      row("c.c", { node_id: "1", stage: "lower" }),
      row("d.c", { node_id: "1", stage: "lower", owner: "1.2" }),
      row("e.c", { node_id: "1", kind: "exit" }),
    ]);
    // A key is a JSON list of finder, node, stage, kind and owner.
    expect(groups.map((group) => names(group.cases))).toEqual([
      ["b.c"],
      ["e.c"],
      ["a.c"],
      ["c.c"],
      ["d.c"],
    ]);
    expect(defectGroups([])).toEqual([]);
  });
});

describe("defectLines", () => {
  it("names the finder and the kind, and the stage and the owner when set", () => {
    const bare = row("corpus/a.c");
    const owned = row("corpus/b.c", {
      kind: "exit",
      stage: "lower",
      owner: "1.2",
    });
    const staged = row("seed 7", { finder: "fuzz", stage: "emit" });
    expect(defectLines([bare, owned, staged])).toEqual([
      `Defect ${bare.id} (diff, output): corpus/a.c`,
      `Defect ${owned.id} (diff, exit, stage lower, node 1.2): corpus/b.c`,
      `Defect ${staged.id} (fuzz, output, stage emit): seed 7`,
    ]);
  });

  it("prints at most 20 lines and then counts the rest", () => {
    const open = Array.from({ length: 25 }, (_, at) => row(`c${at}.c`));
    const lines = defectLines(open);
    expect(lines).toHaveLength(21);
    expect(lines[19]).toBe(`Defect ${open[19]?.id} (diff, output): c19.c`);
    expect(lines[20]).toBe("... and 5 more open defects");
    expect(defectLines(open.slice(0, 20))).toHaveLength(20);
  });

  it("takes another limit and prints nothing for no defect", () => {
    const open = [row("a.c"), row("b.c"), row("c.c")];
    expect(defectLines(open, 1)).toEqual([
      `Defect ${open[0]?.id} (diff, output): a.c`,
      "... and 2 more open defects",
    ]);
    expect(defectLines(open, 0)).toEqual(["... and 3 more open defects"]);
    expect(defectLines([])).toEqual([]);
  });
});
