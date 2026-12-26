import type { ToolContract } from "../toolContractTypes.js";

const workspace = "/work/ia-demo";

/** Description and examples of the `harden_invention` tool. */
export const HARDEN_INVENTION_TEXT = {
  description:
    "Harden the tests of built leaves in a loop: survey them, strengthen each weak leaf with the builder command the user configured, rebuild, and survey again until no leaf is weak. " +
    "Each round runs the mutation survey of survey_invention_tests on the selection: every built buildable leaf, or only the `node_ids` you name, or the leaves `changed_since` a git ref (with `node_ids` the two are a union). `min_score`, `max_mutants`, `isolate` and `concurrency` mean what they mean there. " +
    "Each weak leaf then goes to the builder, one leaf at a time, with the survey's strengthen brief and the rules of the task. " +
    "The builder may only add or change that leaf's test files. IA restores the leaf's source files before trying the tests and records a build only when a test file changed and the strengthened tests pass. The next brief includes the failure, up to the builder's `attempts`. " +
    "Unattributed new files stop work on that leaf. IA leaves them in place and names them in `reason`. On failure IA restores the leaf's saved files and removes only new tests attributable to that leaf. It preserves other nodes' claims and reports later edits detected during rollback. " +
    "After a round that strengthened a leaf, IA rebuilds the stale nodes as reverify_invention does, so the splits above the leaf are verified again, and the next round surveys only the strengthened leaves. A round that finds no weak leaf is followed by a survey of the whole selection, which the journal answers for every leaf whose build did not change. " +
    "The loop stops after two rounds in a row without a weak leaf (`harden.stopped` is `dry`), at `max_rounds` (1 to 10, default 4: `round_limit`), when the builder spend of this call reaches `max_usd` (`budget`; a survey round costs no dollars, so only builder runs count), after a round without progress, which is a round that strengthened no leaf (`no_progress`), when the builder cannot start (`not_started`), when the run journal cannot be written (`journal_error`), and on cancel (`cancelled`). " +
    "A leaf gets no second builder run in one call when its strengthening failed, or when it was strengthened and came back weak with no more mutants killed: its survivors are then probably equivalent mutants. " +
    "Equivalent mutants are your decision, and IA never ignores one by itself: read `harden.survivors`, judge each mutant, and pass the equivalent ones back in `ignore` (`{ file, line, operator, column?, reason }`, up to 64) on the next call. " +
    "It resumes through the survey journal `.ia/survey.jsonl`: with `resume` (default true) a leaf the journal holds for its current build is not surveyed again, so a rerun surveys only the leaves whose build changed. A journaled leaf keeps its journaled mutants, so pass `resume: false` after raising `max_mutants`. " +
    "It needs a `builder` in `.ia/config.json` (set it with configure_invention) and is refused without one. " +
    "The builder runs in the workspace with the user's permissions. This is not a sandbox. Configure only a command you trust. Do not edit the workspace while the tool runs. IA cannot undo edits outside the leaf's saved files. " +
    "The CLI command takes `--progress` and then prints one JSON event per line to stderr; MCP clients that pass a progress token receive notifications/progress. " +
    "Refuses a missing ledger, a workspace with no builder, and a named node that does not exist or has no passing build. " +
    "Returns the projection with `harden`: `harden.rounds` (each round with the leaves `surveyed`, `weak`, `strengthened` and `still_weak`), `harden.stopped`, `harden.survivors` (the surviving mutants of the leaves still weak at the end, each with its `node_id`) and `harden.leaves` (every strengthening: its `attempts`, whether the leaf was `strengthened`, the `reason` it was not, its `spend`, and the files IA `restored` and `removed`). It also returns `briefs` (the strengthen briefs of the leaves still weak), `spend` (the builder runs of this call) and `limitations` (why the loop stopped short of `dry`, one line per leaf still weak, and what the rebuilds and the last survey reported).",
  examples: [
    {
      title: "Harden the tests of every built leaf",
      input: { workspace },
    },
    {
      title: "Harden the leaves changed since a commit, within two dollars",
      input: { workspace, changed_since: "HEAD~1", max_usd: 2 },
    },
    {
      title: "Harden two named leaves, with one mutant judged equivalent",
      input: {
        workspace,
        node_ids: ["1.1", "1.2"],
        ignore: [
          {
            file: "src/a.ts",
            line: 3,
            operator: "<-><=",
            reason: "equivalent: the loop never reaches the bound",
          },
        ],
      },
    },
  ],
} as const satisfies Pick<ToolContract, "description" | "examples">;
