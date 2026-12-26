import type { ToolContract } from "../toolContractTypes.js";

type ToolTexts = Pick<ToolContract, "description" | "examples">;

const workspace = "/work/ia-demo";

/** Description and examples of the `propose_invention_tree` tool. */
export const PROPOSE_INVENTION_TREE_TEXT = {
  description:
    "Propose a first binary decomposition from a real source tree, such as sources REA extracted or recovered. " +
    '`strategy: "dependency"` (the default) reads the import graph of TypeScript, JavaScript, Python, Go, Rust and C files (quoted includes), collapses import cycles into single units, orders them dependencies-first and bisects that order balancing size and crossing imports, so the tree is in build order and each leaf carries `depends_on`; `"directory"` halves each directory by lines and ignores imports. ' +
    "Each file of at most 120 non-blank lines becomes a buildable leaf, and larger files stay undecided for you to decompose. " +
    "Without `apply` it changes nothing and returns the proposal with `would_refuse`, the refusals apply would meet; with `apply: true` on a fresh invention it records the proposal as knowledge and decisions you can then edit with reopen, regroup or swap. " +
    "Refuses a source_dir that is not a directory and applying to an invention whose root already has knowledge. " +
    "Returns the projection with `proposal`, `next` and `ready_to_build`.",
  examples: [
    {
      title: "Preview a decomposition of recovered sources",
      input: { workspace, source_dir: "/work/ia-demo/recovered" },
    },
    {
      title: "Apply it to a fresh invention",
      input: { workspace, source_dir: "/work/ia-demo/recovered", apply: true },
    },
    {
      title: "Preview a directory-balanced decomposition",
      input: {
        workspace,
        source_dir: "/work/ia-demo/recovered",
        strategy: "directory",
      },
    },
  ],
} as const satisfies ToolTexts;
