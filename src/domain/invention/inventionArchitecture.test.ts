import { expect, it } from "vitest";
import { startInvention } from "./inventionUnderstanding.js";
import { inventionArchitecture } from "./inventionArchitecture.js";
import { projectInvention } from "./inventionProjection.js";
import type { InventionNode, InventionLedger } from "./inventionLedger.js";

const citation = {
  basis: "derived" as const,
  reference: "parser.js:14",
  evidence_id: "ev_" + "a".repeat(64),
};
const moduleNode = (node_id: string): InventionNode => ({
  node_id,
  title: "Tokenizer",
  goal: "Read tokens",
  knowledge: {
    what_it_is: "A lexer",
    what_it_does: "Read input",
    how_it_works: "Scan one character at a time",
    sources: [citation],
  },
  decision: {
    kind: "buildable",
    estimated_loc: 14,
    interface: "lex(text)",
    approach: "Single pass",
    test_plan: "Check empty input",
    depends_on: [],
    prior_art: "Lexer v1",
  },
  build: null,
});
const split = (id: string): InventionNode => ({
  ...moduleNode(id),
  decision: { kind: "split", glue: "Feed tokens downstream" },
});
const design = (leaf: InventionNode): InventionLedger => ({
  ...startInvention("Parser", "Read input"),
  architecture_first: true,
  nodes: {
    "1": split("1"),
    "1.1": split("1.1"),
    "1.1.1": moduleNode("1.1.1"),
    "1.1.2": leaf,
    "1.2": moduleNode("1.2"),
  },
});
const leaf = moduleNode("1.1.2");
it("recurses into an unsupported submodule and releases the frontier only after research", () => {
  const unresolved = design({
    ...leaf,
    knowledge: {
      ...leaf.knowledge!,
      sources: [{ ...citation, basis: "inferred" }],
    },
  });
  expect(projectInvention(unresolved).ready_to_build).toEqual([]);
  expect(inventionArchitecture(unresolved)).toMatchObject({
    ready: false,
    next: { node_id: "1.1.2", action: "research" },
  });
  const ready = inventionArchitecture(design(leaf));
  expect(ready).toMatchObject({
    ready: true,
    next: { action: "build", node_id: "1.1.1" },
  });
  for (const fact of [
    citation.reference,
    citation.evidence_id,
    "Lexer v1",
    "Feed tokens downstream",
    "Check empty input",
    "Single pass",
    "lex(text)",
  ])
    expect(ready.markdown).toContain(fact);
});
it("rejects inferred facts and unresolved constraints even with researched siblings", () => {
  const decision = {
    kind: "atomic_fact" as const,
    statement: "Already available",
    sources: [{ ...citation, basis: "inferred" as const }],
  };
  expect(inventionArchitecture(design({ ...leaf, decision })).next.action).toBe(
    "reopen",
  );
  const blocked = design({
    ...leaf,
    decision: {
      kind: "blocked",
      constraint: "Missing permission",
      unblock_condition: null,
      invariant: true,
    },
  });
  expect(inventionArchitecture(blocked)).toMatchObject({
    ready: false,
    next: { action: "resolve" },
  });
  expect(projectInvention(blocked).ready_to_build).toEqual([]);
});
