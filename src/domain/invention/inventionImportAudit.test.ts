import { describe, expect, it } from "vitest";
import { ownerOf, undeclaredImports } from "./inventionImportAudit.js";
import type {
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";

const buildable = (
  depends_on: string[] = [],
  files?: string[],
): InventionDecision => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on,
  ...(files === undefined ? {} : { files }),
});
const built = (path: string) => ({
  build_id: 6,
  passed: true,
  attempts: 1,
  files: [{ path, sha256: "a".repeat(64), loc: 10 }],
  test_files: [],
  loc: 10,
  test_command: ["npm", "test"],
  exit_code: 0,
  duration_ms: 3,
  upstream_build_ids: [],
});
const node = (
  node_id: string,
  decision: InventionDecision,
  path?: string,
): InventionNode => ({
  node_id,
  title: node_id,
  goal: "g",
  knowledge: null,
  decision,
  build: path === undefined ? null : built(path),
});
const ledgerOf = (second: string[] = []): InventionLedger => {
  const nodes = [
    node("1", { kind: "split", glue: "g" }),
    node("1.1", buildable(), "src/a.ts"),
    node("1.2", buildable(second), "src/b.ts"),
  ];
  return {
    format: "rea.invention-ledger",
    version: 1,
    name: "n",
    revision: 6,
    nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
  };
};
const imports = (file: string, ...found: string[]) => new Map([[file, found]]);

describe("undeclaredImports across nested folders", () => {
  const ledger = ledgerOf();
  const nested = node("1.2", {
    kind: "buildable",
    interface: "mm/src/api.h",
    approach: "a",
    test_plan: "t",
    estimated_loc: 1,
    existing: { source: { kind: "invention", path: "mm" } },
    depends_on: [],
  });
  const planned = { ...ledger, nodes: { ...ledger.nodes, "1.2": nested } };

  it("reports an ordering fault when an unpinned child comes after its caller", () => {
    const target = "mm/src/api.h";
    const result = undeclaredImports(
      planned,
      "1.1",
      imports("src/a.ts", target),
    );
    expect(!result.ok && result.error.rule).toBe("tree_order");
    expect(ownerOf(planned, target)).toEqual({ id: "1.2", planned: true });
  });

  it("does not claim a sibling folder with the same prefix", () => {
    const paths = imports("src/a.ts", "mm2/src/api.h");
    expect(undeclaredImports(planned, "1.1", paths).ok).toBe(true);
  });
});

describe("undeclaredImports with several missing dependencies", () => {
  // A real run: src/cli.js imported count.js and format.js from two sibling leaves; naming only
  // the first made each replan add one dependency and drop the other, until IA gave up.
  const three = (): InventionLedger => {
    const nodes = [
      node("1", { kind: "split", glue: "g" }),
      node("1.1", buildable(), "src/a.ts"),
      node("1.2", buildable(), "src/c.ts"),
      node("1.3", buildable(), "src/b.ts"),
    ];
    return {
      format: "rea.invention-ledger",
      version: 1,
      name: "n",
      revision: 6,
      nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
    };
  };

  it("names every missing dependency in one refusal", () => {
    const result = undeclaredImports(
      three(),
      "1.3",
      imports("src/b.ts", "src/a.ts", "src/c.ts", "src/a.ts"),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        rule: "undeclared_dependency",
        node_id: "1.3",
        message:
          "These imports are owned by nodes that are not upstream of 1.3: src/b.ts imports src/a.ts (node 1.1); src/b.ts imports src/c.ts (node 1.2). Add 1.1 and 1.2 to depends_on (they must be built earlier) or remove those imports.",
      },
    });
  });
});

describe("undeclaredImports", () => {
  it("allows a child's file for the parent", () => {
    const result = undeclaredImports(
      ledgerOf(),
      "1",
      imports("g.ts", "src/a.ts"),
    );
    expect(result.ok).toBe(true);
  });

  it("allows a declared dependency's file", () => {
    const result = undeclaredImports(
      ledgerOf(["1.1"]),
      "1.2",
      imports("src/b.ts", "src/a.ts"),
    );
    expect(result.ok).toBe(true);
  });

  it("allows an unowned file and the node's own file", () => {
    const result = undeclaredImports(
      ledgerOf(),
      "1.2",
      imports("src/b.ts", "node_modules/x.js", "src/b.ts"),
    );
    expect(result.ok).toBe(true);
  });

  it("allows no imports and an unknown node's unowned imports", () => {
    expect(undeclaredImports(ledgerOf(), "1.2", new Map()).ok).toBe(true);
    expect(undeclaredImports(ledgerOf(), "9", imports("f", "x")).ok).toBe(true);
  });

  it("refuses a sibling's file without depends_on, naming all four values", () => {
    const result = undeclaredImports(
      ledgerOf(),
      "1.2",
      imports("src/b.ts", "src/a.ts"),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        rule: "undeclared_dependency",
        node_id: "1.2",
        message:
          "File src/b.ts imports src/a.ts, owned by node 1.1, which is not upstream of 1.2. Add 1.1 to depends_on (it must be built earlier) or remove the import.",
      },
    });
  });
});

describe("planned owners", () => {
  const planned = (
    firstFiles?: string[],
    second: string[] = [],
  ): InventionLedger => {
    const nodes = [
      node("1", { kind: "split", glue: "g" }),
      node("1.1", buildable(second, firstFiles)),
      node("1.2", buildable([], ["src/c.ts"])),
    ];
    return {
      format: "rea.invention-ledger",
      version: 1,
      name: "n",
      revision: 6,
      nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
    };
  };
  const refusal = (ledger: InventionLedger, nodeId: string, target: string) => {
    const result = undeclaredImports(ledger, nodeId, imports("f.ts", target));
    return result.ok ? null : result.error;
  };

  it("refuses with tree_order when the planned owner is built later", () => {
    expect(refusal(planned(), "1.1", "src/c.ts")).toEqual({
      rule: "tree_order",
      node_id: "1.1",
      message:
        "File f.ts imports src/c.ts, planned for node 1.2, which is built after 1.1. Swap or regroup so 1.2 comes first, or move the shared code into a node upstream of 1.1.",
    });
  });

  it("refuses with undeclared_dependency when the planned owner is earlier", () => {
    expect(refusal(planned(["src/p.ts"]), "1.2", "src/p.ts")?.rule).toBe(
      "undeclared_dependency",
    );
  });

  it("allows a planned owner that is upstream", () => {
    const ledger = planned(["src/p.ts"]);
    const nodes = {
      ...ledger.nodes,
      "1.2": node("1.2", buildable(["1.1"], ["src/c.ts"])),
    };
    expect(refusal({ ...ledger, nodes }, "1.2", "src/p.ts")).toBeNull();
  });

  it("lets a built owner win over a planned owner for the same path", () => {
    const ledger = planned(["src/a.ts"]);
    const nodes = {
      ...ledger.nodes,
      "1.2": node("1.2", buildable([], ["src/c.ts"]), "src/a.ts"),
    };
    expect(refusal({ ...ledger, nodes }, "1.1", "src/a.ts")?.rule).toBe(
      "undeclared_dependency",
    );
  });

  it("ignores planned files of non-buildable decisions and the node's own plan", () => {
    expect(refusal(planned(["src/own.ts"]), "1.1", "src/own.ts")).toBeNull();
  });
});
