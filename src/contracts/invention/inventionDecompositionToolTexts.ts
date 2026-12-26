import type { ToolContract } from "../toolContractTypes.js";
import { DECIDE_V8_EXAMPLES } from "./inventionDecideV8Examples.js";

type ToolTexts = Pick<ToolContract, "description" | "examples">;

const workspace = "/work/ia-demo";

/** Description and examples of the `start_invention` tool. */
export const START_INVENTION_TEXT = {
  description:
    "Start an invention in a workspace directory: creates the ledger with one root node (id 1) holding the goal. Set `architecture_first: true` to require the whole design to be ready before building. Refuses a workspace that already holds an invention. Returns the invention's projection, with the single `next` step and the `ready_to_build` nodes.",
  examples: [
    {
      title: "Start inventing a rate limiter",
      input: {
        workspace,
        name: "token-bucket",
        goal: "A rate limiter that admits at most N calls per second per key.",
      },
    },
  ],
} as const satisfies ToolTexts;

/** Description and examples of the `record_invention_knowledge` tool. */
export const RECORD_INVENTION_KNOWLEDGE_TEXT = {
  description:
    "Record the three questions about a node's subject: what it is, what it does, and how it works or will be built (`how_it_works`). Cite each claim as observed (seen in a tool result), derived (computed from observations) or inferred (guessed). An observed source may cite an REA `evidence_id`; then `evidence_bundle` must name the exported bundle that contains it, and IA refuses an id the bundle lacks. Pass `expected_revision` when several builders share the workspace. Refuses a node that does not exist and a call without sources. Returns the projection, with `next` and `ready_to_build`; a node needs this knowledge before it can be decided.",
  examples: [
    {
      title: "Record knowledge for the root node",
      input: {
        workspace,
        node_id: "1",
        what_it_is: "A per-key counter that refills at a fixed rate.",
        what_it_does: "Admits a call when a token is free, else rejects it.",
        how_it_works:
          "Tokens refill at rate r up to burst b; each call takes one.",
        sources: [
          { basis: "observed", reference: "docs/limits.md, section Refill" },
          { basis: "inferred", reference: "burst size matches the limit N" },
        ],
      },
    },
  ],
} as const satisfies ToolTexts;

/** Description and examples of the `decide_invention_node` tool. */
export const DECIDE_INVENTION_NODE_TEXT = {
  description:
    "Decide a node whose knowledge is recorded, by `decision.kind`. " +
    "`split` makes exactly two children with distinct titles and the glue joining them, and may list in `depends_on` the earlier nodes its glue imports; " +
    "`atomic_fact` ends the node with a cited fact that already holds; " +
    '`buildable` ends it as one unit with its interface, approach, test plan, optional `prior_art` (existing code considered for reuse, or `catalog:<entry_id>` from search_invention_catalog), optional `reuses` (`{ catalog, entry_id }`: a catalog entry the node vendors unchanged, whose digests submit_invention_build then requires, else catalog_drift), optional `existing` (existing software the node uses instead of building: `{ source, license? }` where `source` is a `package` (`ecosystem`, `name`, `version`), a `git` project (`url`, 40-hex `rev`, optional `path`), a `tool` (`name`, `version_command`, `version`) an `image` (`ref`, `digest`) or a `file` (`path` relative to the workspace, `sha256` of the file: a prebuilt artifact such as a kernel image or firmware, pinned by digest); give no `files`; the leaf is pinned, never built or tested, and a pin change makes its dependents stale through the interface digest; a leaf whose pin is not found in the workspace is refused with existing_missing), optional `mounts` (`{ workspace, node_id, digest }`: a finished node of another invention, whose subtree digest inspect_invention reports with `view: "digest"`; submit_invention_build then requires the node complete, the digest equal and its files on disk to match, else mount_drift, and the build records `mounted_from`) and optional planned `files`; ' +
    "`blocked` names a constraint: a contingent one is not an end but a new root that IA asks you to decompose until it is lifted, and only `invariant: true` (a named law, with `best_achievable`) ends the branch and bounds the invention; " +
    "`regroup` inserts a level under a split node, keeping its built children; " +
    "`swap` (with another node id) exchanges two subtrees, neither containing the other: ids are renumbered, every `depends_on` is rewritten and builds are kept; " +
    '`integration` (`"none"` or `"tests"`) switches an existing split without reopening it: a `none` split is glue-free, so it is complete as soon as its children and dependencies are complete and needs no build (its stamp derives from its children\'s, so a parent still sees any change below it), while `tests` makes it need its own build; splits inserted by extend_invention_tree are `none`; a pipeline split (parts that run as stages) should be `tests` with an end-to-end test, ideally ia invention-diff against a reference; ' +
    "`reopen` discards the decision, its subtree and its build. " +
    'A `buildable` or `split` decision may carry `test_command` (the executable first, no shell): test resolution runs it before the workspace runner and appends no discovered tests, and a split with `integration: "tests"` uses it for its glue build. ' +
    "A `node --test` command whose argument ends in `/` or names an existing directory is refused: list the test files or quote a glob. " +
    "For a program that never exits (a server, an emulator), make `test_command` an `ia invention-expect --pattern <re> --timeout-ms <n> -- <command...>` call, which passes when the combined output matches the pattern and stops the whole process tree. " +
    "Estimate a buildable unit at most 120 non-blank lines (`estimated_loc` 1 to 120); the build may spill up to 240 and is then reported as spilled. " +
    "A new `buildable` decision whose title, interface or approach names a file that another node owns or plans is refused with undeclared_dependency, naming the node to add to `depends_on`, unless that node is upstream of the leaf given the decision's own `depends_on`; a named path resolves against the folders of the leaf's planned files, so `../lib/x.mjs` resolves too, and naming an upstream node's file (an import) is allowed. " +
    "Declare planned `files` so the import audit knows their owner before the node is built: an import of a file planned for a node built later is then refused early as tree_order, and a swap or regroup fixes it. " +
    "Pass `expected_revision` when several builders share the workspace. " +
    "Refuses a node without knowledge or one already decided (already_decided), a swap of the root or of nested nodes (not_swappable), and a swap that would leave a dependency pointing forward (tree_order). " +
    "Returns the projection, with `next` and `ready_to_build`.",
  examples: [
    {
      title: "Split a node into two children",
      input: {
        workspace,
        node_id: "1",
        decision: {
          kind: "split",
          glue: "The limiter looks up a bucket, then asks it to take a token.",
          children: [
            {
              title: "Bucket store",
              goal: "Find or create the bucket of a key.",
            },
            {
              title: "Token bucket",
              goal: "Refill by elapsed time and take a token.",
            },
          ],
        },
      },
    },
    {
      title: "End a node as a buildable unit",
      input: {
        workspace,
        node_id: "1.2",
        decision: {
          kind: "buildable",
          interface: "class TokenBucket { tryTake(nowMs: number): boolean }",
          approach:
            "Store tokens and last refill time; add rate * elapsed, capped at burst.",
          test_plan:
            "Starts full; empties after burst calls; refills with time; caps at burst.",
          estimated_loc: 40,
          depends_on: [],
          files: ["src/tokenBucket.ts"],
          prior_art:
            "Searched npm for token buckets; none matched the per-key API.",
        },
      },
    },
    {
      title: "End a node as existing software: a pinned package",
      input: {
        workspace,
        node_id: "1.1",
        decision: {
          kind: "buildable",
          interface: "import { z } from 'zod'",
          approach: "Use zod as is for schema validation.",
          test_plan: "None: the package is pinned, not built.",
          estimated_loc: 1,
          depends_on: [],
          existing: {
            source: {
              kind: "package",
              ecosystem: "npm",
              name: "zod",
              version: "4.1.0",
            },
            license: "MIT",
          },
        },
      },
    },
    {
      title: "End a node as existing software: a pinned git project",
      input: {
        workspace,
        node_id: "1.2",
        decision: {
          kind: "buildable",
          interface: "libfoo C API, foo.h",
          approach: "Vendor libfoo at a fixed revision.",
          test_plan: "None: the checkout is pinned, not built.",
          estimated_loc: 1,
          depends_on: [],
          existing: {
            source: {
              kind: "git",
              url: "https://github.com/example/libfoo",
              rev: "0123456789abcdef0123456789abcdef01234567",
              path: "vendor/libfoo",
            },
          },
        },
      },
    },
    {
      title: "Swap two subtrees so a dependency comes first",
      input: {
        workspace,
        node_id: "1.1",
        decision: { kind: "swap", with: "1.2" },
      },
    },
    {
      title: "Make a split glue-free so it needs no build",
      input: {
        workspace,
        node_id: "1",
        decision: { kind: "integration", integration: "none" },
      },
    },
    {
      title: "Regroup a split node to make room without losing built children",
      input: {
        workspace,
        node_id: "1",
        decision: {
          kind: "regroup",
          title: "Core limiter",
          goal: "Store buckets and take tokens.",
          glue: "The core limiter and the metrics exporter run side by side.",
          what_it_is: "The original two parts, now one subtree.",
          what_it_does: "Finds a bucket and takes a token.",
          sources: [{ basis: "derived", reference: "the existing split of 1" }],
          second: {
            title: "Metrics",
            goal: "Export admitted and rejected counts.",
          },
        },
      },
    },
    ...DECIDE_V8_EXAMPLES,
  ],
} as const satisfies ToolTexts;
