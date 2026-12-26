import { describe, expect, it } from "vitest";
import {
  counted,
  digestEvidenceRecord,
  listed,
  plainOrQuoted,
  quoted,
  type DraftRecord,
  type EvidenceDigest,
  type PayloadDigests,
} from "./inventionEvidenceDigest.js";

const MISMATCH = "the payload is not what this operation's schema describes";

const record = (operation: string, payload: unknown): DraftRecord => ({
  evidence_id: `ev_${"a".repeat(64)}`,
  operation,
  predicate_type: "thing-seen",
  confidence: "observed",
  limitations: [],
  subject: null,
  normalized_result: payload as DraftRecord["normalized_result"],
});
const run = (
  operation: string,
  payload: unknown,
  tables: readonly PayloadDigests[] = [],
): EvidenceDigest => digestEvidenceRecord(record(operation, payload), tables);
const digest = (over: Partial<EvidenceDigest> = {}): EvidenceDigest => ({
  does: [],
  works: [],
  gaps: [],
  ...over,
});
const lines = (count: number, stem: string): string[] =>
  Array.from({ length: count }, (_, index) => `${stem} ${index}`);
const wide = (count: number): Record<string, number> =>
  Object.fromEntries(
    Array.from({ length: count }, (_, index) => [`k${index}`, index]),
  );

describe("digestEvidenceRecord", () => {
  it("looks an operation up by own key only", () => {
    const inherited: PayloadDigests = Object.create({
      inherited: () => digest({ does: ["never"] }),
    });
    for (const operation of ["toString", "constructor", "__proto__"])
      expect(run(operation, { a: 1 }, [{}, inherited])).toEqual(
        digest({ works: [`${operation} a: 1`] }),
      );
    expect(run("inherited", { a: 1 }, [inherited])).toEqual(
      digest({ works: ["inherited a: 1"] }),
    );
  });

  it("gives the payload to the first table that knows the operation", () => {
    const first: PayloadDigests = {
      op: (payload) => digest({ shape: "thing", does: [String(payload)] }),
    };
    const second: PayloadDigests = {
      op: () => digest({ does: ["second"] }),
      other: () => digest({ works: ["other"] }),
    };
    expect(run("op", 7, [first, second])).toEqual(
      digest({ shape: "thing", does: ["7"] }),
    );
    expect(run("other", 7, [first, second])).toEqual(
      digest({ works: ["other"] }),
    );
  });

  it("falls back to the top-level fields when a table declines or throws", () => {
    const tables: PayloadDigests[] = [
      {
        declines: () => undefined,
        throws: () => {
          throw new Error("not this payload");
        },
      },
    ];
    expect(run("declines", { a: 1 }, tables)).toEqual({
      does: [],
      works: ["declines a: 1"],
      gaps: [`declines: ${MISMATCH}; only its top-level fields are drafted`],
    });
    expect(run("throws", { a: 1 }, tables)).toEqual({
      does: [],
      works: ["throws a: 1"],
      gaps: [`throws: ${MISMATCH}; only its top-level fields are drafted`],
    });
    expect(run("declines", 3, tables)).toEqual({
      does: [],
      works: [],
      gaps: [`declines: ${MISMATCH}; nothing is drafted from it`],
    });
  });

  it("drafts the top-level fields of a payload no table knows", () => {
    const payload = {
      count: 3,
      name: "x",
      ok: true,
      none: null,
      list: [1, 2],
      one: ["a"],
      inner: { a: 1, "b c": 2 },
      empty: {},
    };
    expect(run("op", payload)).toEqual({
      does: [],
      works: [
        "op count: 3",
        'op name: "x"',
        "op ok: true",
        "op none: null",
        "op list: 2 items",
        "op one: 1 item",
        'op inner: {a, "b c"}',
        "op empty: {}",
      ],
      gaps: [],
    });
  });

  it("drafts nothing from a payload that is not a plain object", () => {
    for (const payload of [{}, [1], 3, "text", null])
      expect(run("op", payload)).toEqual(digest());
  });

  it("quotes an operation or a field name that is not one plain word", () => {
    expect(run("do this\nnow", { "a b": 1 }).works).toEqual([
      '"do this\\nnow" "a b": 1',
    ]);
  });
});

describe("the bounds of a digest", () => {
  it("keeps the first twelve fields and the first eight names of an object", () => {
    const made = run("op", wide(13));
    expect(made.works).toHaveLength(12);
    expect(made.works.at(-1)).toBe("op k11: 11");
    expect(made.gaps).toEqual([
      "op: only the first 12 of 13 top-level fields are drafted",
    ]);
    expect(run("op", wide(12)).gaps).toEqual([]);
    expect(run("op", { inner: wide(9) }).works).toEqual([
      "op inner: {k0, k1, k2, k3, k4, k5, k6, k7, …}",
    ]);
  });

  it("keeps forty lines in each list and says how many were left out", () => {
    const tables: PayloadDigests[] = [
      {
        long: () => digest({ does: lines(41, "d"), works: lines(45, "w") }),
        gappy: () => digest({ gaps: lines(41, "g") }),
        full: () => digest({ works: lines(40, "w"), gaps: lines(40, "g") }),
      },
    ];
    const long = run("long", {}, tables);
    expect([long.does.length, long.works.length]).toEqual([40, 40]);
    expect(long.gaps).toEqual(["long: lines left out of the draft: 6"]);
    const gappy = run("gappy", {}, tables);
    expect(gappy.gaps).toHaveLength(40);
    expect(gappy.gaps.at(-2)).toBe("g 38");
    expect(gappy.gaps.at(-1)).toBe("gappy: lines left out of the draft: 2");
    const full = run("full", {}, tables);
    expect([full.works.length, full.gaps.length]).toEqual([40, 40]);
    expect(full.gaps.at(-1)).toBe("g 39");
  });

  it("drops blank lines and a blank shape", () => {
    const tables: PayloadDigests[] = [
      {
        op: () => ({
          shape: " ",
          does: ["", "fact"],
          works: ["\t"],
          gaps: [" "],
        }),
      },
    ];
    const made = run("op", {}, tables);
    expect(made).toEqual(digest({ does: ["fact"] }));
    expect(made).not.toHaveProperty("shape");
  });
});

describe("quoted", () => {
  it("keeps short text and cuts long text to the limit", () => {
    expect(quoted("pci:v00001AF4d00001050")).toBe('"pci:v00001AF4d00001050"');
    expect(quoted("a".repeat(160))).toBe(`"${"a".repeat(160)}"`);
    expect(quoted("a".repeat(200))).toBe(`"${"a".repeat(159)}…"`);
    expect(quoted("abcdef", 4)).toBe('"abc…"');
  });

  it("keeps a quote character and a newline inside one quoted line", () => {
    expect(quoted('say "hi"\nnow')).toBe('"say \\"hi\\"\\nnow"');
  });

  it("escapes the characters a reader cannot see", () => {
    const hidden = String.fromCodePoint(
      0x7f,
      0x85,
      0x200b,
      0x2028,
      0x202e,
      0x2066,
      0xfeff,
      0xe0041,
    );
    const units = "007f 0085 200b 2028 202e 2066 feff db40 dc41".split(" ");
    const escapes = units.map((unit) => `\\u${unit}`).join("");
    expect(quoted(`a${hidden}b`)).toBe(`"a${escapes}b"`);
  });

  it("leaves a visible letter outside ASCII as it is", () => {
    const letter = String.fromCodePoint(0xe9);
    expect(quoted(`caf${letter}`)).toBe(`"caf${letter}"`);
  });
});

describe("line helpers", () => {
  it("prints one plain word bare and quotes any other name", () => {
    expect(plainOrQuoted("module_layout")).toBe("module_layout");
    expect(plainOrQuoted("virtio-gpu.ko")).toBe("virtio-gpu.ko");
    expect(plainOrQuoted("two words")).toBe('"two words"');
    expect(plainOrQuoted("")).toBe('""');
    expect(plainOrQuoted("n".repeat(65))).toBe(`"${"n".repeat(63)}…"`);
  });

  it("counts with the right noun and lists up to a limit", () => {
    expect(counted(1, "byte")).toBe("1 byte");
    expect(counted(4, "byte")).toBe("4 bytes");
    expect(counted(2, "alias", "aliases")).toBe("2 aliases");
    expect(listed(["a", "b"], 2)).toBe("a, b");
    expect(listed(["a", "b", "c", "d"], 2)).toBe("a, b and 2 more");
    expect(listed([], 2)).toBe("");
  });
});
