import { describe, expect, it } from "vitest";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import type { InventionCommand } from "./inventionMethod.js";
import {
  JOINED,
  built,
  codeGen,
  decide,
  found,
  idsIn,
  idsOf,
  know,
  lexer,
  pipeline,
  queue,
  run,
  split,
  unit,
  whyOf,
} from "./inventionSuspects.fixture.js";
import { suspectsOf } from "./inventionSuspects.js";

// The ranking rules are tested in inventionSuspectsRanking.test.ts.

describe("suspectsOf candidates", () => {
  it("gives each built leaf upstream with its source files, its tests and its command", () => {
    expect(found()).toStrictEqual({
      suspects: [
        { ...queue, why: [JOINED] },
        { ...codeGen, why: [] },
        { ...lexer, why: [] },
      ],
      omitted: 0,
      nested: [],
    });
  });

  it("takes the node itself when it is a built leaf, and its dependency as joined directly", () => {
    expect(found({}, { node: "1.2.2" }).suspects).toStrictEqual([
      { ...queue, why: ["joined directly by node 1.2.2"] },
      { ...codeGen, why: [] },
    ]);
    expect(found({}, { node: "1.2.1" }).suspects).toStrictEqual([
      { ...lexer, why: [] },
    ]);
  });

  it("refuses a node that does not exist", () => {
    const result = suspectsOf(pipeline, "1.1.1", { output: "" }, 8);
    expect(result).toStrictEqual({
      ok: false,
      error: "Node 1.1.1 does not exist.",
    });
  });

  it("puts the folder of a nested invention in nested and keeps it out of the suspects", () => {
    const source = { kind: "invention", path: "./drivers/gpu/" };
    // A plain object cast to the node type: the source union may not have the `invention` member yet.
    const nested = {
      ...pipeline.nodes["1.2.1"],
      decision: { ...unit(), existing: { source } },
    } as unknown as InventionNode;
    const ledger: InventionLedger = {
      ...pipeline,
      nodes: { ...pipeline.nodes, "1.2.1": nested },
    };
    const result = found({ output: "src/lexer.c:1: bad" }, { ledger });
    expect(result.nested).toEqual(["drivers/gpu"]);
    expect(result.omitted).toBe(0);
    expect(idsIn(ledger)).toEqual(["1.1", "1.2.2"]);
  });
});

const zod = {
  kind: "package" as const,
  ecosystem: "npm" as const,
  name: "zod",
  version: "4.0.0",
};
/** Node 1 joins the leaf 1.1 and the existing leaf 1.2, whose build passes and even records a file. */
const withExisting = (parser: readonly InventionCommand[]): InventionLedger =>
  run([
    know("1"),
    decide("1", split("Parser", "Schema")),
    know("1.1"),
    know("1.2"),
    decide("1.1", unit()),
    decide("1.2", { ...unit(), existing: { source: zod } }),
    built("1.2", { files: ["vendor/zod.js"] }),
    ...parser,
  ]);

describe("suspectsOf leaves that are no candidates", () => {
  it("takes a built leaf and leaves the existing leaf beside it out", () => {
    const parser = built("1.1", { files: ["src/parser.ts"] });
    const ledger = withExisting([parser]);
    expect(ledger.nodes["1.2"]?.build?.passed).toBe(true);
    expect(idsIn(ledger)).toEqual(["1.1"]);
  });

  it("leaves out a leaf that is not built and a leaf whose build failed", () => {
    const failed = built("1.1", {
      files: ["src/parser.ts"],
      passed: false,
    });
    expect(idsIn(withExisting([]))).toEqual([]);
    expect(idsIn(withExisting([failed]))).toEqual([]);
  });

  it("leaves out a leaf whose build records no source file", () => {
    const tests = built("1.1", { files: ["src/parser.test.ts"] });
    expect(idsIn(withExisting([tests]))).toEqual([]);
  });

  it("puts a recorded boot test and its expect file on the test side", () => {
    const gdt = built("1.1", {
      files: ["arch/gdt.c", "tests/boot_gdt.c", "tests/boot_gdt.expect"],
      tests: ["tests/gdt_cases.txt"],
    });
    const [suspect] = found({}, { ledger: withExisting([gdt]) }).suspects;
    expect(suspect?.files).toEqual(["arch/gdt.c"]);
    expect(suspect?.test_files).toEqual([
      "tests/gdt_cases.txt",
      "tests/boot_gdt.c",
      "tests/boot_gdt.expect",
    ]);
  });
});

const refusal = (nodeId: string, only: string[]): string | null => {
  const result = suspectsOf(pipeline, nodeId, { output: "", only }, 8);
  return result.ok ? null : result.error;
};

describe("suspectsOf with chosen suspects", () => {
  it("gives exactly the chosen ids in their order, whatever the limit", () => {
    const only = ["1.2.2", "1.1", "1.2.2"];
    const result = found({ only }, { limit: 1 });
    expect(result.suspects).toStrictEqual([
      { ...codeGen, why: [] },
      { ...queue, why: [JOINED] },
    ]);
    expect(result.omitted).toBe(0);
  });

  it("still says why a chosen suspect is one", () => {
    const hints = { only: ["1.2.1"], output: "lexer.c:4: bad" };
    const named = ["the output names src/lexer.c"];
    expect(whyOf("1.2.1", hints)).toEqual(named);
  });

  it("ranks when the chosen list is empty", () => {
    expect(idsOf({ only: [] })).toEqual(["1.1", "1.2.2", "1.2.1"]);
  });

  it("refuses an id that is no built leaf at or upstream of the node", () => {
    expect(refusal("1", ["1.1", "1.2"])).toBe(
      "Node 1.2 cannot be a suspect: it is not a built leaf at or upstream of node 1.",
    );
    expect(refusal("1.2.1", ["1.1"])).toBe(
      "Node 1.1 cannot be a suspect: it is not a built leaf at or upstream of node 1.2.1.",
    );
    expect(refusal("1", ["1.9"])).toBe(
      "Node 1.9 cannot be a suspect: it is not a built leaf at or upstream of node 1.",
    );
    expect(refusal("1.2.2", ["1.1", "1.2.2"])).toBeNull();
  });
});
