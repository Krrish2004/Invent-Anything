import { describe, expect, it } from "vitest";
import { JOINED, found, idsOf, whyOf } from "./inventionSuspects.fixture.js";

// The ranking of suspectsOf over the pipeline of the fixture: node 1 failed; 1.1 (the queue) is
// joined directly; 1.2.1 (the lexer) and 1.2.2 (the code generator, the newest build) are not.

const namedBy = (id: string, output: string) => whyOf(id, { output });
const namedAs = (id: string, ...names: string[]) =>
  whyOf(id, { symbols: names.map((name) => ({ name })) });
const stagedAs = (id: string, ...stages: string[]) => whyOf(id, { stages });

describe("suspectsOf ranking by the output", () => {
  it("ranks the leaf whose file the output names first", () => {
    const output = "FAIL\nsrc/lexer.c:12: unexpected token\n";
    const named = ["the output names src/lexer.c"];
    expect(idsOf({ output })).toEqual(["1.2.1", "1.1", "1.2.2"]);
    expect(namedBy("1.2.1", output)).toEqual(named);
  });

  it("reads a base name followed by a colon, and a test file of the leaf", () => {
    const queueC = ["the output names src/queue.c", JOINED];
    const queueH = ["the output names src/queue.h", JOINED];
    const lexerTest = ["the output names tests/test_lexer.c"];
    expect(namedBy("1.1", "queue.c:12: bad length")).toEqual(queueC);
    expect(namedBy("1.1", "see (src/queue.c).")).toEqual(queueC);
    expect(namedBy("1.1", "In file queue.h:3:")).toEqual(queueH);
    expect(namedBy("1.2.1", "tests/test_lexer.c:9")).toEqual(lexerTest);
  });

  it("does not read a name out of a longer name or another folder", () => {
    const outputs = [
      "src/myqueue.c:12: note",
      "lib/queue.c:3: note",
      "vendor/src/queue.c:9: note",
      "my-queue.c:1: note",
      "src/queue.cpp:4: note",
      "the file queue.c is fine",
    ];
    for (const output of outputs)
      expect(namedBy("1.1", output), output).toEqual([JOINED]);
  });
});

describe("suspectsOf ranking by symbols and stages", () => {
  it("gives a symbol whose file is the leaf's more than a direct join", () => {
    const local = [{ name: "emit", file: "src/code-gen.c" }];
    const absolute = [{ name: "emit", file: "/w/src/code-gen.c" }];
    const emit = ["the symbol emit"];
    expect(idsOf({ symbols: local })).toEqual(["1.2.2", "1.1", "1.2.1"]);
    expect(whyOf("1.2.2", { symbols: local })).toEqual(emit);
    expect(whyOf("1.2.2", { symbols: absolute })).toEqual(emit);
  });

  it("gives a symbol named after a source file less than a direct join", () => {
    const symbols = [{ name: "panic" }, { name: "lexer_next" }];
    expect(idsOf({ symbols })).toEqual(["1.1", "1.2.1", "1.2.2"]);
    expect(whyOf("1.2.1", { symbols })).toEqual(["the symbol lexer_next"]);
    expect(namedAs("1.2.1", "lexer")).toEqual(["the symbol lexer"]);
    expect(namedAs("1.2.1", "lexerx")).toEqual([]);
    expect(namedAs("1.2.1", "test_lexer")).toEqual([]);
  });

  it("does not match a symbol by name when its file belongs to another leaf", () => {
    const symbols = [{ name: "lexer_next", file: "src/queue.c" }];
    const both = ["the symbol lexer_next", JOINED];
    expect(whyOf("1.2.1", { symbols })).toEqual([]);
    expect(whyOf("1.1", { symbols })).toEqual(both);
  });

  it("matches a symbol by a file that is one of the leaf's tests", () => {
    const symbols = [{ name: "queue_probe", file: "tests/test_queue.c" }];
    expect(whyOf("1.1", { symbols })).toEqual([
      "the symbol queue_probe",
      JOINED,
    ]);
  });

  it("matches a stage to a file stem, a hyphen and an underscore being the same", () => {
    const stages = ["parse", "code_gen"];
    expect(idsOf({ stages })).toEqual(["1.2.2", "1.1", "1.2.1"]);
    expect(whyOf("1.2.2", { stages })).toEqual(["the stage code_gen"]);
    expect(stagedAs("1.2.1", "lexer")).toEqual(["the stage lexer"]);
    expect(stagedAs("1.2.1", "lex")).toEqual([]);
  });
});

describe("suspectsOf ranking order", () => {
  it("adds the points of every rule and lists the reasons in a fixed order", () => {
    const hints = {
      stages: ["lexer"],
      symbols: [{ name: "lexer_next" }],
      output: "src/lexer.c:3: bad",
    };
    expect(whyOf("1.2.1", hints)).toEqual([
      "the output names src/lexer.c",
      "the symbol lexer_next",
      "the stage lexer",
    ]);
    // 6 points for the stage are more than 4 for the join, and less than 8 for a named file.
    const mixed = { stages: ["lexer"], output: "code-gen.c:7: bad" };
    expect(idsOf(mixed)).toEqual(["1.2.2", "1.2.1", "1.1"]);
  });

  it("puts the newest build first among equals", () => {
    const output = "src/lexer.c:1: bad\nsrc/code-gen.c:2: bad";
    expect(idsOf()).toEqual(["1.1", "1.2.2", "1.2.1"]);
    expect(idsOf({ output })).toEqual(["1.2.2", "1.2.1", "1.1"]);
  });

  it("keeps the first limit and counts the rest", () => {
    const none = found({}, { limit: 0 });
    expect(idsOf({}, 2)).toEqual(["1.1", "1.2.2"]);
    expect(found({}, { limit: 2 }).omitted).toBe(1);
    expect(found({}, { limit: 3 }).omitted).toBe(0);
    expect(none.suspects).toEqual([]);
    expect(none.omitted).toBe(3);
  });
});
