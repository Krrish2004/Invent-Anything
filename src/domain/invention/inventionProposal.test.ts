import { describe, expect, it } from "vitest";
import { proposeInventionTree } from "./inventionProposal.js";
import { inventionProposedNodeSchema } from "./inventionResults.js";

describe("proposeInventionTree", () => {
  it("proposes a parseable tree from raw source entries", () => {
    const nodes = proposeInventionTree(
      [
        { path: "src/a.ts", loc: 40 },
        { path: "src/b.ts", loc: 300 },
        { path: "README.md", loc: 12 },
      ],
      "Recovered app",
    );
    expect(nodes[0]).toMatchObject({
      node_id: "1",
      title: "Recovered app",
      kind: "split",
    });
    expect(nodes.map((n) => n.node_id)).toEqual(
      ["1", "1.1", "1.2", "1.2.1", "1.2.2"].slice(0, nodes.length),
    );
    expect(
      nodes.filter((n) => n.kind === "undecided").map((n) => n.file),
    ).toEqual(["src/b.ts"]);
    for (const node of nodes) {
      expect(inventionProposedNodeSchema.safeParse(node).success).toBe(true);
    }
  });
});
