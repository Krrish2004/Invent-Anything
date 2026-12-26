import { describe, expect, it } from "vitest";
import {
  INVENTION_LEDGER_FORMAT,
  INVENTION_MAX_DEPTH,
  INVENTION_MAX_NODES,
  INVENTION_NODE_LOC_LIMIT,
  INVENTION_NODE_LOC_SPILL_LIMIT,
  INVENTION_ROOT_ID,
  inventionBuildSchema,
  inventionDecisionSchema,
  inventionKnowledgeSchema,
  inventionLedgerSchema,
  inventionNodeIdSchema,
  inventionSourcesSchema,
  inventionText,
} from "./inventionLedger.js";

const source = { basis: "observed", reference: "src/a.ts:1" };
const node = {
  node_id: "1",
  title: "Root",
  goal: "Do it",
  knowledge: null,
  decision: null,
  build: null,
};
const ledger = {
  format: INVENTION_LEDGER_FORMAT,
  version: 1,
  name: "demo",
  revision: 1,
  nodes: { "1": node },
};
const buildable = {
  kind: "buildable",
  interface: "f()",
  approach: "a",
  test_plan: "t",
  estimated_loc: 50,
  depends_on: ["1.1"],
};
const build = {
  build_id: 1,
  passed: true,
  attempts: 1,
  files: [{ path: "a.ts", sha256: "a".repeat(64), loc: 3 }],
  test_files: [],
  loc: 3,
  test_command: ["npm", "test"],
  exit_code: 0,
  duration_ms: 10,
  upstream_build_ids: [null, 2],
};

describe("inventionLedger", () => {
  it("exports the constants", () => {
    expect(INVENTION_NODE_LOC_LIMIT).toBe(120);
    expect(INVENTION_NODE_LOC_SPILL_LIMIT).toBe(240);
    expect(INVENTION_MAX_DEPTH).toBe(24);
    expect(INVENTION_MAX_NODES).toBe(4095);
    expect(INVENTION_ROOT_ID).toBe("1");
  });

  it("parses a minimal valid ledger and a fully populated node", () => {
    expect(inventionLedgerSchema.safeParse(ledger).success).toBe(true);
    const full = {
      ...node,
      knowledge: { what_it_is: "x", what_it_does: "y", sources: [source] },
      decision: buildable,
      build,
    };
    const parsed = inventionLedgerSchema.safeParse({
      ...ledger,
      nodes: { "1": full },
    });
    expect(parsed.success).toBe(true);
  });

  it.each(["1", "1.2", "1.1.2.1"])("accepts node id %s", (id) => {
    expect(inventionNodeIdSchema.safeParse(id).success).toBe(true);
  });

  it.each(["", "2", "1.3", "1.", "1..2", `1${".1".repeat(25)}`])(
    "rejects node id %j",
    (id) => {
      expect(inventionNodeIdSchema.safeParse(id).success).toBe(false);
    },
  );

  it("rejects whitespace-only and over-long text", () => {
    expect(inventionText(5).safeParse("  \n").success).toBe(false);
    expect(inventionText(5).safeParse("abcdef").success).toBe(false);
    expect(inventionText(5).safeParse("abc").success).toBe(true);
    const blank = { ...node, title: "   " };
    expect(
      inventionLedgerSchema.safeParse({ ...ledger, nodes: { "1": blank } })
        .success,
    ).toBe(false);
  });

  it("rejects unknown keys at every level", () => {
    expect(
      inventionLedgerSchema.safeParse({ ...ledger, extra: 1 }).success,
    ).toBe(false);
    const bad = { ...node, extra: 1 };
    expect(
      inventionLedgerSchema.safeParse({ ...ledger, nodes: { "1": bad } })
        .success,
    ).toBe(false);
    expect(
      inventionSourcesSchema.safeParse([{ ...source, extra: 1 }]).success,
    ).toBe(false);
  });

  it("bounds estimated_loc to 1..120", () => {
    const parse = (n: number) =>
      inventionDecisionSchema.safeParse({ ...buildable, estimated_loc: n })
        .success;
    expect([parse(0), parse(1), parse(120), parse(121), parse(1.5)]).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
  });

  it("parses each decision kind and rejects an unknown kind", () => {
    const kinds = [
      { kind: "split", glue: "g" },
      { kind: "atomic_fact", statement: "s", sources: [source] },
      buildable,
      { kind: "blocked", constraint: "c", unblock_condition: null },
      { kind: "blocked", constraint: "c", unblock_condition: "u" },
      {
        kind: "blocked",
        constraint: "c",
        unblock_condition: null,
        invariant: true,
        best_achievable: "partial",
      },
    ];
    for (const kind of kinds)
      expect(inventionDecisionSchema.safeParse(kind).success).toBe(true);
    expect(
      inventionDecisionSchema.safeParse({ kind: "reopen", glue: "g" }).success,
    ).toBe(false);
  });

  it("bounds sources, depends_on and build fields", () => {
    expect(inventionSourcesSchema.safeParse([]).success).toBe(false);
    expect(
      inventionSourcesSchema.safeParse(Array(32).fill(source)).success,
    ).toBe(true);
    expect(
      inventionSourcesSchema.safeParse(Array(33).fill(source)).success,
    ).toBe(false);
    expect(
      inventionDecisionSchema.safeParse({
        ...buildable,
        depends_on: Array(65).fill("1.1"),
      }).success,
    ).toBe(false);
    expect(inventionBuildSchema.safeParse(build).success).toBe(true);
    const files = [{ path: "a", sha256: "A".repeat(64), loc: 1 }];
    expect(inventionBuildSchema.safeParse({ ...build, files }).success).toBe(
      false,
    );
    for (const patch of [
      { test_command: [] },
      { test_command: [""] },
      { build_id: 0 },
      { attempts: 0 },
      { loc: -1 },
      { exit_code: 1.5 },
      { upstream_build_ids: [0] },
      { upstream_build_ids: Array(67).fill(null) },
    ])
      expect(
        inventionBuildSchema.safeParse({ ...build, ...patch }).success,
      ).toBe(false);
    expect(
      inventionBuildSchema.safeParse({ ...build, exit_code: null }).success,
    ).toBe(true);
  });

  it("refuses node keys that are not node ids and strips __proto__", () => {
    const body = JSON.stringify(node);
    const parse = (key: string) =>
      inventionLedgerSchema.safeParse(
        JSON.parse(
          `{"format":"${INVENTION_LEDGER_FORMAT}","version":1,"name":"d","revision":1,"nodes":{"1":${body},"${key}":${body}}}`,
        ),
      );
    expect(parse("1.2").success).toBe(true);
    expect(parse("toString").success).toBe(false);
    expect(parse("1.3").success).toBe(false);
    const stripped = parse("__proto__");
    if (!stripped.success) throw new Error("expected __proto__ to be stripped");
    expect(Object.keys(stripped.data.nodes)).toEqual(["1"]);
    expect(Object.getPrototypeOf(stripped.data.nodes)).toBe(Object.prototype);
  });

  it("rejects a wrong format, version or revision", () => {
    for (const patch of [{ format: "x" }, { version: 2 }, { revision: 0 }])
      expect(
        inventionLedgerSchema.safeParse({ ...ledger, ...patch }).success,
      ).toBe(false);
  });
});

describe("split depends_on", () => {
  it("accepts an optional bounded depends_on on a split and refuses an explicit undefined", () => {
    const parse = (value: unknown) =>
      inventionDecisionSchema.safeParse({
        kind: "split",
        glue: "g",
        ...(value as object),
      });
    expect(parse({ depends_on: ["1.1"] }).success).toBe(true);
    expect(parse({ depends_on: [] }).success).toBe(true);
    expect(parse({}).success).toBe(true);
    expect(parse({ depends_on: Array(64).fill("1.1") }).success).toBe(true);
    expect(parse({ depends_on: Array(65).fill("1.1") }).success).toBe(false);
    expect(parse({ depends_on: ["2"] }).success).toBe(false);
    expect(parse({ depends_on: undefined }).success).toBe(false);
  });
});

describe("v2 optional fields", () => {
  const ev = `ev_${"a".repeat(64)}`;
  const file = { path: "a.ts", sha256: "0".repeat(64), loc: 1 };
  const buildable = {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
  };
  const build = {
    build_id: 1,
    passed: true,
    attempts: 1,
    files: [file],
    test_files: [],
    loc: 1,
    test_command: ["x"],
    exit_code: 0,
    duration_ms: 0,
    upstream_build_ids: [],
  };
  const base = { basis: "observed", reference: "r" };
  const sources = (extra: object) =>
    inventionSourcesSchema.safeParse([{ ...base, ...extra }]).success;
  const decision = (extra: object) =>
    inventionDecisionSchema.safeParse({ ...buildable, ...extra }).success;
  const withFile = (extra: object) =>
    inventionBuildSchema.safeParse({ ...build, files: [{ ...file, ...extra }] })
      .success;
  const withLedger = (extra: object) =>
    inventionLedgerSchema.safeParse({ ...ledger, ...extra }).success;

  it("accepts evidence_id on a source and refuses malformed or undefined", () => {
    expect(sources({ evidence_id: ev })).toBe(true);
    expect(sources({})).toBe(true);
    expect(sources({ evidence_id: "ev_abc" })).toBe(false);
    expect(sources({ evidence_id: ev.toUpperCase() })).toBe(false);
    expect(sources({ evidence_id: undefined })).toBe(false);
  });

  it("accepts prior_art on a buildable decision and refuses blank, long or undefined", () => {
    expect(decision({ prior_art: "lib x" })).toBe(true);
    expect(decision({})).toBe(true);
    expect(decision({ prior_art: "  " })).toBe(false);
    expect(decision({ prior_art: "x".repeat(2001) })).toBe(false);
    expect(decision({ prior_art: undefined })).toBe(false);
  });

  it("accepts test_command on buildable and split decisions and refuses bad ones", () => {
    const split = { kind: "split", glue: "g" };
    const accepts = (value: unknown, base: object) =>
      inventionDecisionSchema.safeParse({ ...base, test_command: value })
        .success;
    for (const base of [buildable, split]) {
      expect(accepts(["qemu-system-x86_64", "-kernel", "k"], base)).toBe(true);
      expect(accepts([], base)).toBe(false);
      expect(accepts([""], base)).toBe(false);
      expect(accepts(["  "], base)).toBe(false);
      expect(accepts(["x".repeat(4097)], base)).toBe(false);
      expect(accepts(Array(64).fill("a"), base)).toBe(true);
      expect(accepts(Array(65).fill("a"), base)).toBe(false);
      expect(accepts(undefined, base)).toBe(false);
      expect(inventionDecisionSchema.safeParse(base).success).toBe(true);
    }
    expect(
      inventionDecisionSchema.safeParse({
        kind: "atomic_fact",
        statement: "s",
        sources: [source],
        test_command: ["a"],
      }).success,
    ).toBe(false);
  });

  it("accepts measure on a build file and refuses other values or undefined", () => {
    expect(withFile({ measure: "whole" })).toBe(true);
    expect(withFile({ measure: "diff" })).toBe(true);
    expect(withFile({})).toBe(true);
    expect(withFile({ measure: "partial" })).toBe(false);
    expect(withFile({ measure: undefined })).toBe(false);
  });

  it("accepts base_commit on the ledger as 40 or 64 hex and refuses malformed or undefined", () => {
    expect(withLedger({ base_commit: "a".repeat(40) })).toBe(true);
    expect(withLedger({ base_commit: "b".repeat(64) })).toBe(true);
    expect(withLedger({})).toBe(true);
    expect(withLedger({ base_commit: "a".repeat(41) })).toBe(false);
    expect(withLedger({ base_commit: "A".repeat(40) })).toBe(false);
    expect(withLedger({ base_commit: undefined })).toBe(false);
  });
});

describe("v2 blocked decision", () => {
  it("rejects a malformed invariant or an empty best_achievable on blocked", () => {
    const base = { kind: "blocked", constraint: "c", unblock_condition: null };
    for (const extra of [{ invariant: "yes" }, { best_achievable: " " }])
      expect(
        inventionDecisionSchema.safeParse({ ...base, ...extra }).success,
      ).toBe(false);
  });
});

describe("knowledge how_it_works", () => {
  it("records the third question of the method and stays optional", () => {
    const base = { what_it_is: "x", what_it_does: "y", sources: [source] };
    expect(inventionKnowledgeSchema.safeParse(base).success).toBe(true);
    expect(
      inventionKnowledgeSchema.safeParse({ ...base, how_it_works: "z" })
        .success,
    ).toBe(true);
    expect(
      inventionKnowledgeSchema.safeParse({ ...base, how_it_works: "  " })
        .success,
    ).toBe(false);
    expect(
      inventionKnowledgeSchema.safeParse({ ...base, how_it_works: undefined })
        .success,
    ).toBe(false);
  });
});

describe("v3 ledger fields", () => {
  it("accepts 1..64 planned files on a buildable decision only", () => {
    const parse = (files: unknown) =>
      inventionDecisionSchema.safeParse({ ...buildable, files }).success;
    const paths = (count: number) =>
      Array.from({ length: count }, (_, index) => `src/f${index}.ts`);
    expect([parse(paths(1)), parse(paths(64))]).toEqual([true, true]);
    expect([parse([]), parse(paths(65)), parse([" "])]).toEqual([
      false,
      false,
      false,
    ]);
    expect(inventionDecisionSchema.safeParse(buildable).success).toBe(true);
    expect(
      inventionDecisionSchema.safeParse({
        kind: "split",
        glue: "g",
        files: ["a.ts"],
      }).success,
    ).toBe(false);
  });

  it("accepts interface and mutation stamps on a build, absent for old builds", () => {
    const parse = (extra: object) =>
      inventionBuildSchema.safeParse({ ...build, ...extra }).success;
    expect(parse({})).toBe(true);
    expect(parse({ interface_digest: "a".repeat(64), interface_id: 3 })).toBe(
      true,
    );
    expect([
      parse({ interface_digest: "A".repeat(64) }),
      parse({ interface_digest: "a".repeat(63) }),
      parse({ interface_id: 0 }),
    ]).toEqual([false, false, false]);
    expect([
      parse({ mutation: { mutants: 5, killed: 5 } }),
      parse({ mutation: { mutants: 0, killed: 0 } }),
      parse({ mutation: { mutants: 2, killed: 3 } }),
      parse({ mutation: { mutants: -1, killed: 0 } }),
      parse({ mutation: { mutants: 2, killed: 1, extra: 1 } }),
    ]).toEqual([true, true, false, false, false]);
    expect([
      parse({ mutation: { mutants: 2, killed: 1, ignored: 1 } }),
      parse({ mutation: { mutants: 2, killed: 1, ignored: -1 } }),
    ]).toEqual([true, false]);
  });
});

describe("inventionLedger text and file-list limits", () => {
  const accepts =
    (schema: { safeParse: (v: unknown) => { success: boolean } }) =>
    (value: unknown) =>
      schema.safeParse(value).success;

  it("limits buildable interface text to 4000 characters", () => {
    const parse = accepts(inventionDecisionSchema);
    expect([
      parse({ ...buildable, interface: "x".repeat(4000) }),
      parse({ ...buildable, interface: "x".repeat(4001) }),
    ]).toEqual([true, false]);
  });

  it("limits blocked unblock_condition text to 4000 characters", () => {
    const parse = accepts(inventionDecisionSchema);
    const blocked = { kind: "blocked", constraint: "c" };
    expect([
      parse({ ...blocked, unblock_condition: "x".repeat(4000) }),
      parse({ ...blocked, unblock_condition: "x".repeat(4001) }),
    ]).toEqual([true, false]);
  });

  it("limits build files to 64 entries", () => {
    const parse = accepts(inventionBuildSchema);
    const entries = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        path: `f${i}.ts`,
        sha256: "a".repeat(64),
        loc: 1,
      }));
    expect([
      parse({ ...build, files: entries(64) }),
      parse({ ...build, files: entries(65) }),
    ]).toEqual([true, false]);
  });

  it("limits build test files and test command to 2048 entries", () => {
    const parse = accepts(inventionBuildSchema);
    const entry = { path: "t.ts", sha256: "a".repeat(64), loc: 1 };
    expect([
      parse({ ...build, test_files: Array(2048).fill(entry) }),
      parse({ ...build, test_files: Array(2049).fill(entry) }),
      parse({ ...build, test_command: Array(2048).fill("a") }),
      parse({ ...build, test_command: Array(2049).fill("a") }),
    ]).toEqual([true, false, true, false]);
  });

  it("bounds a source evidence id to 64 hex characters", () => {
    const parse = (n: number) =>
      inventionSourcesSchema.safeParse([
        { ...source, evidence_id: `ev_${"a".repeat(n)}` },
      ]).success;
    expect([parse(63), parse(64), parse(65)]).toEqual([false, true, false]);
  });

  it("bounds a buildable approach and a blocked constraint to 4000 characters", () => {
    const approach = (n: number) =>
      inventionDecisionSchema.safeParse({
        ...buildable,
        approach: "a".repeat(n),
      }).success;
    expect([approach(4000), approach(4001)]).toEqual([true, false]);
    const constraint = (n: number) =>
      inventionDecisionSchema.safeParse({
        kind: "blocked",
        constraint: "c".repeat(n),
        unblock_condition: null,
      }).success;
    expect([constraint(4000), constraint(4001)]).toEqual([true, false]);
  });
});
