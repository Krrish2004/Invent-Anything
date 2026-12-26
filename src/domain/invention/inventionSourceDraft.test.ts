import { describe, expect, it } from "vitest";
import { inventionKnowledgeSchema } from "./inventionLedger.js";
import { draftKnowledgeFromSource } from "./inventionSourceDraft.js";

const file = (
  path: string,
  doc: string | null,
  exports: { signature: string; doc: string | null }[] = [],
  imports: string[] = [],
) => ({ path, doc, exports, imports });

const asKnowledge = (draft: ReturnType<typeof draftKnowledgeFromSource>) => {
  const { gaps: _gaps, ...knowledge } = draft;
  return knowledge;
};

describe("draftKnowledgeFromSource", () => {
  const files = [
    file(
      "src/a/store.ts",
      "Keeps records. Second sentence.",
      [
        { signature: "export const get = ...", doc: "Reads one. More." },
        { signature: "export const put = ...", doc: null },
      ],
      ["./ledger.js", "node:fs"],
    ),
    file("src/a/util.ts", null),
  ];
  const upstream = [
    { node_id: "1.1", title: "Ledger", path: "src/a/ledger.ts" },
    { node_id: "1.2", title: "Other", path: "src/b/other.ts" },
  ];
  const draft = draftKnowledgeFromSource(files, "Store", upstream);

  it("states what it is from the first file doc's first sentence", () => {
    expect(draft.what_it_is).toBe("Keeps records.");
  });

  it("falls back to title, count and paths without any file doc", () => {
    const bare = draftKnowledgeFromSource([file("a.ts", null)], "T", []);
    expect(bare.what_it_is).toBe("T: 1 source file (a.ts).");
    expect(bare.gaps).toContain("what it is");
  });

  it("writes a sentence per export, signature alone when undocumented", () => {
    expect(draft.what_it_does).toBe(
      "`export const get = ...` — Reads one.\n`export const put = ...`",
    );
  });

  it("names the upstream nodes that own its imports", () => {
    expect(draft.how_it_works).toBe("Built on 1.1 Ledger.");
    const none = draftKnowledgeFromSource([file("a.ts", "d")], "T", upstream);
    expect(none.how_it_works).toBe("No internal imports.");
  });

  it("says so when imports match no upstream node", () => {
    const orphan = draftKnowledgeFromSource(
      [file("a.ts", "d", [], ["./missing.js"])],
      "T",
      upstream,
    );
    expect(orphan.how_it_works).toBe("Imports no upstream node's files.");
  });

  it("matches python and go style imports to upstream paths", () => {
    const result = draftKnowledgeFromSource(
      [file("m.py", "d", [], [".pkg.ledger", "example.com/x/b"])],
      "T",
      [
        { node_id: "1.1", title: "L", path: "pkg/ledger.py" },
        { node_id: "1.2", title: "B", path: "b/other.go" },
      ],
    );
    expect(result.how_it_works).toBe("Built on 1.1 L, 1.2 B.");
  });

  it("lists undocumented exports as gaps", () => {
    expect(draft.gaps).toEqual(["undocumented export: export const put = ..."]);
  });

  it("flags no exports as a gap with a stated answer", () => {
    const empty = draftKnowledgeFromSource([file("a.ts", "Doc.")], "T", []);
    expect(empty.what_it_does).toBe("No exports found in the source files.");
    expect(empty.gaps).toContain("what it does");
  });

  it("cites each file as observed, at most 32, without evidence ids", () => {
    expect(draft.sources).toEqual([
      { basis: "observed", reference: "src/a/store.ts" },
      { basis: "observed", reference: "src/a/util.ts" },
    ]);
    const many = Array.from({ length: 40 }, (_, i) => file(`f${i}.ts`, null));
    expect(draftKnowledgeFromSource(many, "T", []).sources).toHaveLength(32);
  });

  it("validates against the ledger knowledge schema", () => {
    expect(inventionKnowledgeSchema.safeParse(asKnowledge(draft)).success).toBe(
      true,
    );
  });

  it("caps texts to the schema limits and stays valid", () => {
    const long = "x".repeat(6000);
    const huge = draftKnowledgeFromSource(
      [
        file(
          "a.ts",
          long,
          Array.from({ length: 200 }, (_, i) => ({
            signature: `export const s${i} = ${long.slice(0, 100)}`,
            doc: null,
          })),
        ),
      ],
      "T",
      [],
    );
    expect(huge.what_it_is.length).toBeLessThanOrEqual(4000);
    expect(huge.what_it_does.length).toBeLessThanOrEqual(4000);
    expect(huge.gaps.every((gap) => gap.length <= 2000)).toBe(true);
    expect(inventionKnowledgeSchema.safeParse(asKnowledge(huge)).success).toBe(
      true,
    );
  });
});
