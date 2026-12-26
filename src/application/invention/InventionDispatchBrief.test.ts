import { describe, expect, it } from "vitest";
import { inventionBuilderBrief } from "../../domain/invention/inventionBuilderBrief.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { dispatchBrief, testFirstSection } from "./InventionDispatchBrief.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const WS = "/work/space";
const SERIAL_PAIR = "`tests/boot_serial.c`, `tests/boot_serial.expect`";

const node = (
  id: string,
  decision: InventionNode["decision"],
): InventionNode => ({
  node_id: id,
  title: `T${id}`,
  goal: `G${id}`,
  knowledge: {
    what_it_is: "a",
    what_it_does: "b",
    sources: [{ basis: "observed", reference: "r" }],
  },
  decision,
  build: null,
});
const leaf = (files: string[]) =>
  ({
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
    files,
  }) as InventionNode["decision"];

/** A root split over two leaves that plan the given files. */
const treeOf = (left: string[], right: string[]): InventionLedger => {
  const nodes = [
    node("1", { kind: "split", glue: "PARENT GLUE" }),
    node("1.1", leaf(left)),
    node("1.2", leaf(right)),
  ];
  return {
    format: "rea.invention-ledger",
    version: 1,
    name: "n",
    revision: 1,
    nodes: Object.fromEntries(nodes.map((one) => [one.node_id, one])),
  };
};
const KERNEL_TREE = treeOf(
  ["arch/serial.c", "arch/serial.h"],
  ["src/fmt.c", "src/fmt.h"],
);
const NODE_TREE = treeOf(["src/a.ts", "src/b.ts"], ["src/c.ts"]);

const contextOf = (ports: object): InventionServiceContext => ({
  store: {} as unknown as InventionLedgerStore,
  probe: ports as unknown as InventionBuildProbe,
  queue: new WorkspaceQueue(),
});
const PLAIN = contextOf({});
const KERNEL = contextOf({
  runnerFacts: async () => ok({ files: ["Makefile", "Makefile:boot"] }),
});

/** The brief dispatch writes for a leaf of the ledger, with the leaf's planned files as dispatch passes them. */
const briefOf = async (
  context: InventionServiceContext,
  ledger: InventionLedger,
  nodeId: string,
  testFirst = false,
): Promise<string> => {
  const decision = ledger.nodes[nodeId]?.decision;
  const files = decision?.kind === "buildable" ? (decision.files ?? []) : [];
  const job = { workspace: WS, node_id: nodeId };
  const plan = { files, testFirst };
  const result = await dispatchBrief(context, ledger, job, plan);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};
const whatToDoOf = (text: string): string =>
  text.slice(text.indexOf("## What to do"));

describe("testFirstSection", () => {
  it("names the boot test of an arch leaf with its expect file", () => {
    expect(testFirstSection(["arch/serial.c", "arch/serial.h"])).toBe(
      "## Write the tests first\n\nWrite tests/boot_serial.c and tests/boot_serial.expect first, from the interface and test plan above. The boot test must fail before the implementation exists.",
    );
  });

  it("keeps its sentence for a leaf whose expected test is one file", () => {
    expect(testFirstSection(["src/a.ts", "src/b.ts"])).toBe(
      "## Write the tests first\n\nWrite src/a.test.ts first, from the interface and test plan above. It must fail before the implementation exists.",
    );
    expect(testFirstSection(["src/fmt.c", "src/fmt.h"])).toContain(
      "\n\nWrite tests/test_fmt.c first, from the interface",
    );
    expect(testFirstSection(["src/kmain.c"])).toContain(
      "\n\nWrite tests/boot_kernel.expect first, from the interface and test plan above. It must fail",
    );
    expect(testFirstSection([])).toContain("a colocated test file first");
  });
});

describe("dispatchBrief", () => {
  it("passes kernel architecture and device facts to a relevant dispatched builder", async () => {
    const context = contextOf({
      runnerFacts: async () =>
        ok({
          files: ["Makefile:boot", "Makefile:kernel64", "Makefile:devices"],
        }),
    });
    const tree = treeOf(["arch/virtio_gpu.c"], ["src/fmt.c"]);
    const text = await briefOf(context, tree, "1.1");
    expect(text).toContain("enters long mode");
    expect(text).toContain("## Driver conventions");
    expect(text).toContain("tests/boot_<name>.<frame>.frame");
    expect(await briefOf(context, tree, "1.2")).not.toContain(
      "## Driver conventions",
    );
  });

  it("uses corpus instructions for a compiler leaf's test-first step", async () => {
    const original = NODE_TREE.nodes["1.1"]!;
    const tree = {
      ...NODE_TREE,
      name: "Tiny compiler",
      nodes: {
        ...NODE_TREE.nodes,
        "1.1": {
          ...original,
          decision: {
            ...original.decision!,
            test_command: [
              "rea",
              "invention-diff",
              "--subject",
              '["node","bin/run.mjs"]',
              "--corpus",
              "corpus/*.src",
              "--expected-ext",
              ".expected",
            ],
          },
        },
      },
    };
    const text = await briefOf(PLAIN, tree, "1.1", true);
    expect(text).toContain("Prepare the planned corpus files");
    expect(text).toContain("## Compiler conventions");
    expect(text).toContain("Write only the planned files for that corpus run");
    expect(text).not.toContain("src/a.test.ts");
  });
  it("adds the kernel conventions to a leaf of a kernel workspace and keeps its other lines", async () => {
    const kernel = await briefOf(KERNEL, KERNEL_TREE, "1.2");
    const plain = await briefOf(PLAIN, KERNEL_TREE, "1.2");
    expect(kernel).toContain("## Kernel conventions");
    expect(kernel).not.toContain("This node's boot test files");
    expect(kernel).toContain("PARENT GLUE");
    expect(plain).not.toContain("Kernel conventions");
    expect(whatToDoOf(kernel)).toBe(whatToDoOf(plain));
    expect(whatToDoOf(plain)).toContain(
      "- Write the tests in one test file, `tests/test_fmt.c`. IA expects the tests at that path only.",
    );
  });

  it("names both boot test files in the test-first brief of an arch leaf", async () => {
    const text = await briefOf(KERNEL, KERNEL_TREE, "1.1", true);
    expect(text).toMatch(
      /^## Write the tests first\n\nWrite tests\/boot_serial\.c and tests\/boot_serial\.expect first, /u,
    );
    expect(text).toContain("exists.\n\n# Node 1.1: T1.1");
    expect(text).toContain(`- This node's boot test files: ${SERIAL_PAIR}.`);
    expect(text).toContain(
      `- Write exactly these files: \`arch/serial.c\`, \`arch/serial.h\`, ${SERIAL_PAIR}.`,
    );
    const unprobed = await briefOf(PLAIN, KERNEL_TREE, "1.1");
    expect(unprobed).toContain("## Kernel conventions");
    expect(unprobed).not.toContain("Write the tests first");
  });

  it("leaves the brief of a node leaf as it was", async () => {
    const statuses = inventionStatuses(NODE_TREE);
    const built = inventionBuilderBrief(NODE_TREE, statuses, "1.1");
    if (!built.ok) throw new Error(built.error.message);
    expect(built.value).not.toContain("Kernel conventions");
    expect(await briefOf(PLAIN, NODE_TREE, "1.1")).toBe(built.value);
    expect(await briefOf(PLAIN, NODE_TREE, "1.1", true)).toBe(
      `${testFirstSection(["src/a.ts", "src/b.ts"])}\n\n${built.value}`,
    );
  });

  it("refuses a node that has no builder brief, with or without test-first", async () => {
    const split = { workspace: WS, node_id: "1" };
    for (const testFirst of [false, true]) {
      const plan = { files: [], testFirst };
      const result = await dispatchBrief(PLAIN, NODE_TREE, split, plan);
      expect(!result.ok && result.error.rule).toBe("not_buildable");
    }
    const missing = { workspace: WS, node_id: "9" };
    const empty = { files: [], testFirst: false };
    const refused = await dispatchBrief(KERNEL, NODE_TREE, missing, empty);
    expect(!refused.ok && refused.error.rule).toBe("unknown_node");
  });

  it("reads the runner facts once, as dispatch_invention", async () => {
    const calls: string[][] = [];
    const context = contextOf({
      runnerFacts: async (workspace: string, operation: string) => {
        calls.push([workspace, operation]);
        return ok({ files: [] });
      },
    });
    await briefOf(context, NODE_TREE, "1.1");
    expect(calls).toEqual([[WS, "dispatch_invention"]]);
  });
});
