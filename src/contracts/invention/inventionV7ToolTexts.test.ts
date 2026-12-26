import { describe, expect, it } from "vitest";

import { decideInventionNodeInputSchema } from "../../domain/invention/inventionDecideRequest.js";
import { ADOPT_INVENTION_TEXT } from "./inventionAdoptToolText.js";
import { GATHER_INVENTION_KNOWLEDGE_TEXT } from "./inventionAgentToolTexts.js";
import {
  INSPECT_INVENTION_TEXT,
  SUBMIT_INVENTION_BUILD_TEXT,
} from "./inventionBuildToolTexts.js";
import {
  CONFIGURE_INVENTION_TEXT,
  TIDY_INVENTION_TREE_TEXT,
} from "./inventionConfigureToolTexts.js";
import { DECIDE_INVENTION_NODE_TEXT } from "./inventionDecompositionToolTexts.js";
import {
  EXTEND_INVENTION_TREE_TEXT,
  REVERIFY_INVENTION_TEXT,
} from "./inventionMaintenanceToolTexts.js";
import { PROPOSE_INVENTION_TREE_TEXT } from "./inventionProposalToolText.js";

const has = (text: { description: string }, words: readonly string[]) => {
  for (const word of words) expect(text.description).toContain(word);
};

describe("v7 tool texts", () => {
  it("documents existing leaves on decide, with a package and a git example", () => {
    has(DECIDE_INVENTION_NODE_TEXT, [
      "`existing`",
      "`package`",
      "`git`",
      "`tool`",
      "`image`",
      "give no `files`",
      "pinned, never built or tested",
      "interface digest",
      "existing_missing",
    ]);
    const kinds = DECIDE_INVENTION_NODE_TEXT.examples
      .filter((e) => e.title.includes("existing software"))
      .map((e) => {
        const parsed = decideInventionNodeInputSchema.parse(e.input);
        const decision = parsed.decision as {
          existing?: { source: { kind: string } };
        };
        return decision.existing?.source.kind;
      });
    expect(kinds).toEqual(["package", "git"]);
  });

  it("documents submit, gather, configure, reverify and inspect additions", () => {
    has(SUBMIT_INVENTION_BUILD_TEXT, ["`files: []`", "pin", "`batched: true`"]);
    has(GATHER_INVENTION_KNOWLEDGE_TEXT, [
      "`prior_art: true`",
      "declared dependencies",
      "PATH",
      "`registries`",
    ]);
    has(CONFIGURE_INVENTION_TEXT, [
      "`test_runner.batch`",
      "`{report}`",
      "`vitest-json`",
      "`jest-json`",
      "`junit`",
      "`builder`",
      "`registries`",
      "merges",
    ]);
    has(REVERIFY_INVENTION_TEXT, [
      "test_runner.batch",
      "batched",
      "up to 24 ready leaves",
      "at most `concurrency` at a time",
    ]);
    has(INSPECT_INVENTION_TEXT, ["`bom`", "`bill_of_materials`"]);
  });

  it("documents would_refuse on previews and existing software on adopt", () => {
    for (const text of [
      ADOPT_INVENTION_TEXT,
      EXTEND_INVENTION_TREE_TEXT,
      PROPOSE_INVENTION_TREE_TEXT,
      TIDY_INVENTION_TREE_TEXT,
    ])
      has(text, ["`would_refuse`"]);
    has(ADOPT_INVENTION_TEXT, [
      "pinned existing leaf",
      "Existing software",
      "`bill_of_materials`",
    ]);
  });
});
