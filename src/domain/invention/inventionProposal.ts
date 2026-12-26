import { layoutProposal } from "./inventionProposalLayout.js";
import type { InventionProposedNode } from "./inventionResults.js";
import { groupSourceEntries } from "./inventionSourceTrie.js";

/** Proposes a binary decomposition of a source tree given its `{ path, loc }` entries. */
export const proposeInventionTree = (
  entries: readonly { path: string; loc: number }[],
  rootTitle: string,
): InventionProposedNode[] =>
  layoutProposal(groupSourceEntries(entries), rootTitle);
