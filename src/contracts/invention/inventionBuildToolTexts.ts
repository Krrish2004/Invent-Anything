import type { ToolContract } from "../toolContractTypes.js";

/** Description and examples of the tool that submits a node's build. */
export const SUBMIT_INVENTION_BUILD_TEXT = {
  description:
    "Submit the files and test command of a buildable leaf or a glue node, and run that test command. " +
    "The command runs in the workspace with no shell and with the user's permissions: this is not a sandbox, so choose only commands you would run yourself. " +
    "`test_command` is optional: when omitted IA resolves it from the workspace's `.ia/config.json` test runner and the tests it discovers (colocated tests of the files plus test files that import them), and `test_files` may then be omitted too. A build may record up to 2048 test files and test command arguments. " +
    "Test resolution order: an explicit `test_command` in this call wins, then the node's own `test_command` from its decision (nothing discovered is appended), then the workspace runner with the discovered tests. " +
    "An existing leaf (decided with `existing`) is submitted with `files: []`: IA checks the pin instead of running tests, and refuses it with existing_missing when the pin is not found. " +
    "A build made from a batched round (one test command for several leaves, as reverify_invention runs with a configured `test_runner.batch`) records `batched: true`. " +
    "IA measures the files itself; the target is 120 non-blank lines, and a build up to 240 is accepted and reported as `spilled`; above 240 it is refused (loc_limit). A glue node may submit only test_files. " +
    "Existing files the node edits go in edited_files and count only the non-blank lines added since the invention's base commit. " +
    "IA reads the imports of TypeScript, JavaScript, Python, Go, Rust and C (quoted includes) files and refuses a build that imports a file owned by a node outside its upstream set (undeclared_dependency, or tree_order when the owner is planned to be built later). " +
    "With require_red: true, IA runs the tests against empty stubs and restores the files. The command must finish with a nonzero exit code. A pass gives tests_not_red. A timeout, cancellation, runner error or missing exit code cannot establish red. A timeout during mutation testing counts as a killed mutant. " +
    "With require_mutation: { min_score, max_mutants }, IA then mutates the implementation one small change at a time (flipped comparisons, swapped && and ||, flipped booleans, integer literals plus one, a removed call statement, a negated `if` or `while` condition, a returned value replaced by the language's empty value), runs the tests per mutant and refuses a score below min_score (default 0.6) with tests_weak, listing the surviving mutants; `require_mutation.ignore` lists surviving mutants judged equivalent (`{ file, line, operator, column?, reason }`, up to 64; `column` picks one site on the line): they leave the score and the build records them; the originals are always restored and the build records the mutation score. " +
    "With `isolate: true` the red and mutation checks run in a temporary copy of the workspace instead of in place, so parallel builders can verify at the same time; the real test run stays in the workspace, and the copy is a convenience, not a security boundary. " +
    "A node decided with `reuses` (a catalog entry vendored unchanged) must carry the entry's file digests, else it is refused with catalog_drift; the build records `reused_from` and its tests still run. " +
    "A rebuild whose public interface is unchanged keeps the node's interface id, so dependents declared in depends_on stay complete (early cutoff); a parent split always rebuilds when a child does. " +
    "When several agents build one tree, pass your `agent` name, the same one you gave claim_invention_node: a node claimed by another agent is refused (claimed_elsewhere), and a passing build releases your claim. " +
    "Refused until decomposition is closed and every upstream node is complete, and refused if any file the build rests on has changed since that file was verified; a refusal names the rule and leaves the ledger unchanged. " +
    "Pass expected_revision when several builders share the workspace. " +
    "A failing test is a successful call whose build.passed is false. " +
    "Returns the build result and the invention's projection: the single next step (next) and the nodes buildable now (ready_to_build).",
  examples: [
    {
      title: "Build a leaf: one implementation file and its test",
      input: {
        workspace: "/work/ia-demo",
        node_id: "1.1",
        files: ["src/parser.ts"],
        test_files: ["src/parser.test.ts"],
        test_command: ["npx", "vitest", "run", "src/parser.test.ts"],
        require_red: true,
        require_mutation: { min_score: 0.6, max_mutants: 8 },
      },
    },
    {
      title: "Build glue: only a test file over its two children",
      input: {
        workspace: "/work/ia-demo",
        node_id: "1",
        test_files: ["src/app.test.ts"],
        test_command: ["npx", "vitest", "run", "src/app.test.ts"],
        timeout_ms: 60000,
      },
    },
  ],
} as const satisfies Pick<ToolContract, "description" | "examples">;

/** Description and examples of the tool that inspects an invention. */
export const INSPECT_INVENTION_TEXT = {
  description:
    "Read an invention without changing it. " +
    "view is summary for progress and the verdict, tree for every node, node for one node (pass node_id), brief for a node's self-contained builder contract (pass node_id), diagram for a Mermaid flowchart, history for the latest events (limit, default 50), " +
    "waves for the whole remaining build schedule (each wave is the set of nodes that can be built at the same time once earlier waves are done), report for one Markdown document (verdict, tree with status, size, spill and mutation score, constraints, knowledge sources by basis, history summary), plan for a Markdown plan regenerated from the ledger (a tree block with id, title, kind, files or glue and status, then a section per node with its goal, knowledge, decision contract, files, tests and build), or claims for the live builder claims; " +
    "`architecture` returns a design snapshot in `architecture.markdown` with the ledger revision, `architecture.ready` for design readiness, and `architecture.next` for the next research, decomposition or execution step; " +
    "`impact` (pass `since`, a git ref such as main or HEAD~1) lists `files` changed since the ref, including uncommitted and untracked ones, `changed` (the nodes owning them), `rebuild` (their ancestors with integration tests) and `rebuild_if_interface_changes` (the `depends_on` dependents, which the interface cutoff may spare); " +
    "`html` returns one self-contained page, with no network and everything escaped, showing the tree as collapsible nodes with status, knowledge, decision, files, tests, build size, spill and mutation score, plus the verdict and progress; " +
    "`digest` (pass `node_id`) reports the subtree digest of a finished node, the value another invention pins in `mounts`; " +
    "`bom` returns `bill_of_materials`: each existing leaf's kind, name or url, version or rev, license and the nodes that depend on it; " +
    "`defects` returns open failing cases from .ia/defects.jsonl, with a count, short lines and groups represented by their shortest case. " +
    "verify_files true re-hashes built files and reports any that changed; a built node whose files changed is `stale`, counts as not complete so its dependents wait, and its next action is `rebuild` once its own upstream is complete (reverify_invention does this in order). " +
    "Progress also reports `estimate_ratios` (the ratio of built to estimated lines, overall, by language and by area) over completed leaves; size advice for an unbuilt leaf uses the matching ratio and warns when the calibrated estimate passes 120 and again past 240. " +
    "Refuses a missing ledger, a node, brief or digest view without a known node_id, and an impact view without `since`. " +
    "Returns the requested view and the invention's projection: the single next step (next) and the nodes buildable now (ready_to_build).",
  examples: [
    {
      title: "See every node",
      input: { workspace: "/work/ia-demo", view: "tree" },
    },
    {
      title: "Check whether built files changed",
      input: { workspace: "/work/ia-demo", verify_files: true },
    },
    {
      title: "Plan parallel builders from the remaining waves",
      input: { workspace: "/work/ia-demo", view: "waves" },
    },
    {
      title: "Export the plan as Markdown",
      input: { workspace: "/work/ia-demo", view: "plan" },
    },
    {
      title: "Inspect the architecture and find its next step",
      input: { workspace: "/work/ia-demo", view: "architecture" },
    },
    {
      title: "List what a change since main touches",
      input: { workspace: "/work/ia-demo", view: "impact", since: "main" },
    },
    {
      title: "Render the tree as a self-contained HTML page",
      input: { workspace: "/work/ia-demo", view: "html" },
    },
    {
      title: "Get the subtree digest of a finished node",
      input: { workspace: "/work/ia-demo", view: "digest", node_id: "1.1" },
    },
    {
      title: "List the existing software the invention depends on",
      input: { workspace: "/work/ia-demo", view: "bom" },
    },
    {
      title: "List open failing cases",
      input: { workspace: "/work/ia-demo", view: "defects" },
    },
    {
      title: "Get the builder brief of a node ready to build",
      input: { workspace: "/work/ia-demo", view: "brief", node_id: "1.1" },
    },
  ],
} as const satisfies Pick<ToolContract, "description" | "examples">;
