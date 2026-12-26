import { describe, expect, it } from "vitest";
import { decideInventionNodeInputSchema } from "./inventionDecideRequest.js";
import { decisionFromSource } from "./inventionSourceDecision.js";

const description = {
  path: "src/a/foo.ts",
  doc: "Parses foo files. Second sentence.",
  exports: [
    { signature: "export const a: () => 1", doc: "Returns one." },
    { signature: "export const b: () => 2", doc: null },
  ],
  imports: [],
};

const parse = (decision: unknown) =>
  decideInventionNodeInputSchema.safeParse({
    workspace: "/tmp/ws",
    node_id: "1.1",
    decision,
  });

/** The test plan of a file adopted with no tests, and the sentence that asks for one test path. */
const planOf = (path: string) => {
  const source = { path, doc: null, exports: [], imports: [] };
  return decisionFromSource(source, { depends_on: [] }, [], 1).test_plan;
};
const add = (path: string) => `No tests discovered; add ${path}.`;

describe("decisionFromSource", () => {
  it("describes the file from its doc, exports, tests and size", () => {
    const decision = decisionFromSource(
      description,
      { depends_on: ["1.2"] },
      ["src/a/foo.test.ts"],
      40,
    );
    expect(decision).toEqual({
      kind: "buildable",
      interface: "export const a: () => 1; export const b: () => 2",
      approach: "Implemented in src/a/foo.ts: Parses foo files.",
      test_plan: "Tests: src/a/foo.test.ts",
      estimated_loc: 40,
      depends_on: ["1.2"],
      files: ["src/a/foo.ts"],
      prior_art: "existing code adopted by adopt_invention",
    });
    expect(parse(decision).success).toBe(true);
  });

  it("falls back to the first export doc, no exports and no tests", () => {
    const first = decisionFromSource(
      { ...description, doc: null },
      { depends_on: [] },
      ["a.test.ts", "b.test.ts"],
      1,
    );
    expect(first.approach).toBe("Implemented in src/a/foo.ts: Returns one.");
    expect(first.test_plan).toBe("Tests: a.test.ts, b.test.ts");
    const bare = decisionFromSource(
      { path: "src/x.ts", doc: null, exports: [], imports: [] },
      { depends_on: [] },
      [],
      0,
    );
    expect(bare.interface).toBe("No exports");
    expect(bare.approach).toBe("Implemented in src/x.ts.");
    expect(bare.test_plan).toBe("No tests discovered; add src/x.test.ts.");
    expect(bare.estimated_loc).toBe(1);
    expect(parse(bare).success).toBe(true);
  });

  it("names the test IA expects for the file when none was discovered", () => {
    expect(planOf("lib/y.mjs")).toBe(add("lib/y.test.mjs"));
    expect(planOf("pkg/z.py")).toBe(add("pkg/test_z.py"));
    expect(planOf("p/w.go")).toBe(add("p/w_test.go"));
    expect(planOf("src/fmt.c")).toBe(add("tests/test_fmt.c"));
    expect(planOf("src/fmt.h")).toBe(add("tests/test_fmt.c"));
    expect(planOf("arch/serial.c")).toBe(add("tests/boot_serial.c"));
    expect(planOf("arch/idt.S")).toBe(add("tests/boot_idt.c"));
  });

  it("names the kernel's expect file for src/kmain.c, which has no test file", () => {
    expect(planOf("src/kmain.c")).toBe(add("tests/boot_kernel.expect"));
  });

  it("falls back to the plain .test name for a file without a convention", () => {
    expect(planOf("lib/a.rs")).toBe(add("lib/a.test.rs"));
    expect(planOf("Makefile")).toBe(add("Makefile.test"));
  });

  it("caps loc at 120 and interface at 4000 characters", () => {
    const big = {
      ...description,
      exports: Array.from({ length: 200 }, (_, i) => ({
        signature: `export const value${i}: number`,
        doc: null,
      })),
    };
    const decision = decisionFromSource(big, { depends_on: [] }, [], 9999);
    expect(decision.estimated_loc).toBe(120);
    expect(decision.interface.length).toBe(4000);
    expect(parse(decision).success).toBe(true);
  });
});
