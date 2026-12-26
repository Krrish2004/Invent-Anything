import { describe, expect, it } from "vitest";
import { INVENTION_NODE_LOC_LIMIT } from "../../domain/invention/inventionLedger.js";
import { proposeInventionTreeInputSchema } from "../../domain/invention/inventionRequests.js";
import { PROPOSE_INVENTION_TREE_TEXT } from "./inventionProposalToolText.js";

describe("PROPOSE_INVENTION_TREE_TEXT", () => {
  it("has examples that parse with the propose request schema", () => {
    expect(PROPOSE_INVENTION_TREE_TEXT.examples.length).toBeGreaterThan(0);
    for (const example of PROPOSE_INVENTION_TREE_TEXT.examples)
      expect(
        proposeInventionTreeInputSchema.safeParse(example.input).success,
      ).toBe(true);
  });
  it("explains apply, the 120-line leaves and undecided large files", () => {
    const text = PROPOSE_INVENTION_TREE_TEXT.description;
    expect(text).toContain("apply");
    expect(text).toContain("120");
    expect(text).toContain("undecided");
  });
  it("names both strategies and the supported languages", () => {
    const text = PROPOSE_INVENTION_TREE_TEXT.description;
    for (const word of ["dependency", "directory", "depends_on", "Rust"])
      expect(text).toContain(word);
  });
  it("shows a preview and an applying example that match their titles", () => {
    const parsed = PROPOSE_INVENTION_TREE_TEXT.examples.map((example) => ({
      title: example.title,
      input: proposeInventionTreeInputSchema.parse(example.input),
    }));
    const applying = parsed.filter((example) => example.input.apply);
    expect(applying).toHaveLength(1);
    expect(applying[0]?.title).toMatch(/^Apply/);
    for (const example of parsed.filter((candidate) => !candidate.input.apply))
      expect(example.title).toMatch(/^Preview/);
  });
  it("states the real leaf size limit", () => {
    expect(PROPOSE_INVENTION_TREE_TEXT.description).toContain(
      `${INVENTION_NODE_LOC_LIMIT} non-blank lines`,
    );
  });
});
