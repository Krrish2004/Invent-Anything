import { describe, expect, it } from "vitest";

import { applyInventionCommand } from "./inventionMethod.js";
import type {
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { namedPaths, newDecisionGuard } from "./inventionNamedPaths.js";

type Buildable = Extract<InventionDecision, { kind: "buildable" }>;

const leaf = (
  files: string[],
  dependsOn: string[] = [],
  text: Partial<Buildable> = {},
): Buildable => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on: dependsOn,
  files,
  ...text,
});
const split: InventionDecision = { kind: "split", glue: "g" };
const node = (
  id: string,
  decision: InventionDecision | null = null,
): InventionNode => ({
  node_id: id,
  title: `Title ${id}`,
  goal: "g",
  knowledge: null,
  decision,
  build: null,
});
const ledgerOf = (nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "test",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});

// The MCP stack-VM run: 1.1.2.2 is bin/run.mjs, 1.2.1.2.2 is bin/ref.mjs.
const vm = (): InventionLedger =>
  ledgerOf([
    node("1", split),
    node("1.1", split),
    node("1.1.1", leaf(["src/assembler.mjs"])),
    node("1.1.2", split),
    node("1.1.2.1", leaf(["src/vm.mjs"])),
    node("1.1.2.2"),
    node("1.2", split),
    node("1.2.1", split),
    node("1.2.1.1", leaf(["lib/ref-parse.mjs"])),
    node("1.2.1.2", split),
    node("1.2.1.2.1", leaf(["lib/ref-exec.mjs"])),
    node("1.2.1.2.2"),
  ]);

const runDecision = (dependsOn: string[], interfaceText?: string): Buildable =>
  leaf(["bin/run.mjs", "test/run.test.mjs"], dependsOn, {
    interface:
      interfaceText ??
      "Imports { assemble } from '../src/assembler.mjs' and { run } from '../src/vm.mjs'.",
    approach: "Call assemble(text) and run(bytecode, out).",
  });
const refDecision = (dependsOn: string[]): Buildable =>
  leaf(["bin/ref.mjs", "test/ref.test.mjs"], dependsOn, {
    approach:
      "bin/ref.mjs imports parseAsm from ../lib/ref-parse.mjs and execProgram from ../lib/ref-exec.mjs.",
  });

const guard = (ledger: InventionLedger, id: string, decision: Buildable) =>
  newDecisionGuard(id, decision)(ledger);

// A kernel: 1.1 owns the interrupt stubs in assembly, 1.2 is the table that points at them.
const kernel = (): InventionLedger =>
  ledgerOf([
    node("1", split),
    node("1.1", leaf(["arch/isr.S", "arch/isr.h"])),
    node("1.2"),
  ]);
const idtDecision = (dependsOn: string[]): Buildable =>
  leaf(["arch/idt.c"], dependsOn, {
    interface: "idt_install() points every gate at a stub of arch/isr.S.",
  });

describe("namedPaths", () => {
  it("names assembly files and linker scripts", () => {
    expect(
      namedPaths("link arch/boot.S and arch/isr.s with arch/linker.ld"),
    ).toEqual(["arch/boot.S", "arch/isr.s", "arch/linker.ld"]);
  });

  it("still leaves shell scripts, shared libraries and other look-alikes out", () => {
    expect(
      namedPaths("run scripts/x.sh, load out/lib.so and read conf/a.ldif"),
    ).toEqual([]);
    expect(namedPaths("boot.S and linker.ld have no slash")).toEqual([]);
  });
});

describe("newDecisionGuard for kernel files", () => {
  it("refuses a leaf that names another node's assembly file without depending on it", () => {
    const result = guard(kernel(), "1.2", idtDecision([]));
    expect(!result.ok && result.error.rule).toBe("undeclared_dependency");
    expect(!result.ok && result.error.message).toBe(
      "This leaf uses arch/isr.S, which node 1.1 owns; add 1.1 to depends_on (it is built first), or give this leaf its own file.",
    );
  });

  it("accepts it once depends_on names the owner", () => {
    expect(guard(kernel(), "1.2", idtDecision(["1.1"])).ok).toBe(true);
  });
});

describe("newDecisionGuard", () => {
  it("refuses the stack-VM run leaf decided without its imports, naming the nodes to add", () => {
    const result = guard(vm(), "1.1.2.2", runDecision([]));
    expect(!result.ok && result.error.rule).toBe("undeclared_dependency");
    expect(!result.ok && result.error.message).toBe(
      "This leaf uses src/assembler.mjs, which node 1.1.1 owns; add 1.1.1 to depends_on (it is built first), or give this leaf its own file.",
    );
  });

  it("accepts it once depends_on names the owners", () => {
    expect(guard(vm(), "1.1.2.2", runDecision(["1.1.1", "1.1.2.1"])).ok).toBe(
      true,
    );
  });

  it("resolves ../lib paths in the approach and refuses the reference leaf", () => {
    const refused = guard(vm(), "1.2.1.2.2", refDecision(["1.2.1.2.1"]));
    expect(!refused.ok && refused.error.message).toContain("lib/ref-parse.mjs");
    expect(!refused.ok && refused.error.message).toContain("add 1.2.1.1");
    expect(
      guard(vm(), "1.2.1.2.2", refDecision(["1.2.1.1", "1.2.1.2.1"])).ok,
    ).toBe(true);
  });

  it("accepts a file owned by a node inside an upstream split's subtree", () => {
    expect(guard(vm(), "1.1.2.2", runDecision(["1.1"])).ok).toBe(true);
  });

  it("resolves ./x.mjs against the folder of the leaf's own file", () => {
    const decision = leaf(["src/cli.mjs"], [], {
      approach: "imports ./assembler.mjs",
    });
    const result = guard(vm(), "1.1.2.2", decision);
    expect(!result.ok && result.error.message).toContain("src/assembler.mjs");
    expect(
      guard(vm(), "1.1.2.2", { ...decision, depends_on: ["1.1.1"] }).ok,
    ).toBe(true);
  });

  it("accepts the leaf's own files and unrelated or bare names", () => {
    const decision = runDecision(
      [],
      "export main() in bin/run.mjs, see node:fs",
    );
    expect(guard(vm(), "1.1.2.2", decision).ok).toBe(true);
  });

  it("refuses an owner that is not upstream, even when other dependencies exist", () => {
    const result = guard(vm(), "1.1.2.2", runDecision(["1.2.1.1"]));
    expect(!result.ok && result.error.rule).toBe("undeclared_dependency");
  });

  it("ignores split decisions", () => {
    expect(newDecisionGuard("1.1.2", split)(vm()).ok).toBe(true);
  });

  it("is not part of replay: applying the same decision without the guard succeeds", () => {
    const ledger = vm();
    const known = {
      ...node("1.1.2.2"),
      knowledge: { what_it_is: "w", what_it_does: "d", sources: [] },
    } as unknown as InventionNode;
    const applied = applyInventionCommand(
      { ...ledger, nodes: { ...ledger.nodes, "1.1.2.2": known } },
      {
        kind: "decide",
        node_id: "1.1.2.2",
        decision: runDecision([]),
      },
    );
    expect(applied.ok).toBe(true);
  });
});
