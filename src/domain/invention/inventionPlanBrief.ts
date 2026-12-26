import { compilerPlannerConventions } from "./inventionCompilerConventions.js";
import {
  driverPlannerConventions,
  isDriverWork,
} from "./inventionDriverConventions.js";
import { describeExistingSource } from "./inventionExisting.js";
import {
  guestConventions,
  KERNEL_PLAN_CONVENTIONS,
  kernelPlannerConventions,
  type KernelBriefFacts,
} from "./inventionKernelConventions.js";
import {
  INVENTION_NODE_LOC_LIMIT,
  type InventionLedger,
  type InventionNode,
} from "./inventionLedger.js";
import type { InventionPriorArt } from "./inventionMaintenanceResults.js";
import { NESTED_DECISION_LINE, nestedSection } from "./inventionNestedBrief.js";
import { ownershipSection } from "./inventionOwnershipTable.js";
import {
  knowledgeSection,
  referencesSection,
  type InventionReference,
} from "./inventionReferences.js";
import type { InventionNodeStatus } from "./inventionStatus.js";
import { childIdsOf, parentIdOf } from "./inventionTreeShape.js";

/** Where a planner may write a long answer, relative to the workspace. */
export const planAnswerPath = (nodeId: string): string =>
  `.ia/briefs/plan-${nodeId}.answer.json`;

const SHAPE = `{
  "knowledge": {
    "what_it_is": "...", "what_it_does": "...", "how_it_works": "...",
    "sources": [{ "basis": "observed" | "derived" | "inferred", "reference": "..." }]
  },
  "decision": <one of the decisions below>
}`;

const DECISIONS = `- split: { "kind": "split", "glue": "how the two children join", "integration": "none", "children": [{ "title": "...", "goal": "..." }, { "title": "...", "goal": "..." }] }
- buildable: { "kind": "buildable", "interface": "exported names and signatures", "approach": "...", "test_plan": "...", "estimated_loc": 40, "files": ["src/x.ts"], "depends_on": [] }
- existing: { "kind": "buildable", "interface": "...", "approach": "...", "test_plan": "...", "estimated_loc": 1, "depends_on": [], "existing": { "source": { "kind": "package", "ecosystem": "npm", "name": "...", "version": "..." } } } (no files)
- atomic_fact: { "kind": "atomic_fact", "statement": "...", "sources": [{ "basis": "observed", "reference": "..." }] }
- blocked: { "kind": "blocked", "constraint": "...", "unblock_condition": null, "invariant": false, "best_achievable": "..." }`;

const rules = (nodeId: string): string =>
  `## Rules

Decide exactly one of:
- split into exactly two children, each with a title and a goal, plus the glue that joins them. A split whose parts run one after another as stages (a pipeline, such as lexer, parser, checker, code generator; a chain of three or more stages nests as splits whose right child is the rest of the chain) is only correct end to end: set integration "tests" on that split and give it a test_command (an argv list) that runs an end-to-end test, ideally a differential one (ia invention-diff --subject ... --oracle ... --corpus ...). Other splits may use integration "none".
- buildable: one unit of at most ${INVENTION_NODE_LOC_LIMIT} non-blank lines. Give its interface, approach, test_plan, estimated_loc (at most ${INVENTION_NODE_LOC_LIMIT}), the planned files, and depends_on only on node ids that come earlier in the tree.
  A buildable leaf writes source files and their tests together; never plan a leaf that only writes tests.
- existing: a buildable with "existing" and no files, when existing software already does this job.
- atomic_fact: the node already holds and nothing needs building.
- blocked: a named constraint forbids it.

Prefer existing software when a prior-art candidate fits. For a tool, copy its version exactly as the candidate line shows it: IA pins it by checking that the version command prints that text. Keep leaves small. Each leaf owns its files: never name another leaf's file in a title or interface; give new code its own file that imports the other.

The host owns REA research and Evidence export. Use its recorded findings and the sources available in this brief. Describe unsupported mechanisms as gaps or inferences, and split open questions into smaller testable parts. Leave Evidence IDs and bundle recording to the host.

Print only the JSON answer as your final output. If it is longer than 3000 characters, also write it to ${planAnswerPath(nodeId)}.`;

const line = (label: string, node: InventionNode | undefined): string =>
  node === undefined
    ? `- ${label}: none`
    : `- ${label} ${node.node_id}: ${node.title}\n  Goal: ${node.goal}`;

const familySection = (
  ledger: InventionLedger,
  node: InventionNode,
): string => {
  const parentId = parentIdOf(node.node_id);
  const parent = parentId === null ? undefined : ledger.nodes[parentId];
  const siblingId =
    parentId === null
      ? undefined
      : childIdsOf(parentId).find((id) => id !== node.node_id);
  const sibling = siblingId === undefined ? undefined : ledger.nodes[siblingId];
  const glue =
    parent?.decision?.kind === "split" ? parent.decision.glue : undefined;
  return [
    "## Context",
    line("Parent", parent),
    ...(glue === undefined ? [] : [`  Split glue: ${glue}`]),
    line("Sibling", sibling),
  ].join("\n");
};

const priorArtSection = (priorArt: readonly InventionPriorArt[]): string =>
  priorArt.length === 0
    ? ""
    : [
        "## Prior-art candidates",
        ...priorArt.map(
          ({ source, provides, why }) =>
            `- ${describeExistingSource(source)}: ${provides} (${why})`,
        ),
      ].join("\n");

const previousSection = (previous: string | undefined): string =>
  previous === undefined
    ? ""
    : `## The last decision failed\n\nIA decided this node before, but building it failed, so IA reopened it. Decide differently, or fix what the failure names:\n\n${previous}`;

const isMakeTest = (runner: readonly string[]): boolean =>
  runner[0] === "make" && runner[1] === "test";

const C_CONVENTIONS =
  '\n\nThis is a C workspace (C11, no external libraries). A leaf is `src/x.c` with its header `src/x.h`; its tests are `tests/test_x.c`, which include `check.h` and use `CHECK(cond)`, and have their own `main` returning 0. Give the leaf a test_command of `["make","test","TESTS=tests/test_x.c"]`; the Makefile builds that test against every `src/*.c`, so only `tests/test_x.c` may define `main`.';

const runnerSection = (runner: readonly string[] | undefined): string =>
  runner === undefined
    ? ""
    : `${workspaceText(runner)}${isMakeTest(runner) ? C_CONVENTIONS : ""}`;

const workspaceText = (runner: readonly string[]): string =>
  `## Workspace\n\nTests run with \`${runner.join(" ")}\`, given the test files. Plan files and tests that this runner runs, in its language, or give the leaf a test_command that tests it. For node --test, list test files or quote a glob; a directory argument such as test/ runs nothing. A test_command is an argv list: the program first, each word its own element.`;

const smallSection = (smallLoc: number | undefined): string =>
  smallLoc === undefined
    ? ""
    : `## Small leaves\n\nLeaves of at most ${smallLoc} non-blank lines are built by a cheaper model. When a leaf you would estimate just above ${smallLoc} lines splits naturally, prefer splitting it into leaves at or below ${smallLoc}.`;

const diffSection = (diffCommand: readonly string[] | undefined): string => {
  if (diffCommand === undefined) return "";
  const argv = (words: readonly string[]) => JSON.stringify(words);
  const flags = [
    "--subject",
    JSON.stringify(["node", "bin/compile.mjs"]),
    "--oracle",
    JSON.stringify(["node", "ref/interpret.mjs"]),
    "--corpus",
    "corpus/*.src",
  ];
  return `## Differential test runner\n\nThe differential test runner on this machine is ${argv(diffCommand)}; give it --subject and --oracle as JSON argv arrays and --corpus a glob, e.g. test_command: ${argv([...diffCommand, ...flags])}.`;
};

/** What else a brief can carry: the test runner, prior-art candidates, and why the node's last decision failed. */
export interface PlanBriefExtras {
  readonly references?: readonly InventionReference[];
  readonly runner?: readonly string[];
  readonly priorArt?: readonly InventionPriorArt[];
  readonly previous?: string;
  /** The argv of `ia invention-diff` on this machine; named in the brief so a test_command can run it. */
  readonly diffCommand?: readonly string[];
  /** The size of leaves a cheaper model builds; set only when the builder has a small model. */
  readonly smallLoc?: number;
  /** True for a kernel workspace (a Makefile with a `boot` target beside `arch/linker.ld`): the brief adds the kernel conventions. */
  readonly kernel?: boolean;
  readonly kernelBrief?: KernelBriefFacts;
  /** Offer nested inventions even when the ledger has no nested leaf yet. */
  readonly nested?: boolean;
}

const kernelSections = (
  node: InventionNode,
  { kernel, kernelBrief, runner }: PlanBriefExtras,
): string[] => {
  if (kernel !== true && kernelBrief === undefined) return [];
  const work = `${node.title} ${node.goal}`;
  const drivers = kernelBrief?.drivers;
  return [
    kernelBrief !== undefined
      ? kernelPlannerConventions(kernelBrief)
      : runner !== undefined && isMakeTest(runner)
        ? KERNEL_PLAN_CONVENTIONS
        : "",
    drivers !== undefined && isDriverWork(work)
      ? driverPlannerConventions(drivers)
      : "",
    guestConventions(work),
  ];
};

/** The Markdown brief that asks a planner for one node's knowledge and decision. */
export const planBrief = (
  ledger: InventionLedger,
  statuses: ReadonlyMap<string, InventionNodeStatus>,
  nodeId: string,
  extras: PlanBriefExtras = {},
): string => {
  const node = ledger.nodes[nodeId];
  if (node === undefined) return `# Node ${nodeId} does not exist`;
  const needs =
    statuses.get(nodeId) === "needs_knowledge"
      ? "knowledge and a decision"
      : "a decision (its knowledge is already recorded)";
  const nested = nestedSection(ledger, node.node_id, {
    ...(extras.nested === true && { offer: true }),
    ...(extras.runner !== undefined && { runner: extras.runner }),
  });
  const decisions =
    nested === "" ? DECISIONS : `${DECISIONS}\n${NESTED_DECISION_LINE}`;
  const kernel = extras.kernel === true || extras.kernelBrief !== undefined;
  return [
    `# Plan node ${node.node_id}: ${node.title}`,
    `Invention: ${ledger.name}\nGoal of the invention: ${ledger.nodes["1"]?.goal ?? ""}`,
    `## This node\n\n- Id: ${node.node_id}\n- Title: ${node.title}\n- Goal: ${node.goal}\n- Needs: ${needs}`,
    knowledgeSection(node),
    familySection(ledger, node),
    ownershipSection(ledger, nodeId),
    previousSection(extras.previous),
    runnerSection(extras.runner),
    ...kernelSections(node, extras),
    smallSection(extras.smallLoc),
    diffSection(extras.diffCommand),
    compilerPlannerConventions({
      name: ledger.name,
      goal: ledger.nodes["1"]?.goal ?? "",
      kernel,
      nodeId,
      ...(extras.diffCommand !== undefined && {
        diffCommand: extras.diffCommand,
      }),
    }),
    nested,
    referencesSection(extras.references ?? [], ledger),
    rules(node.node_id),
    priorArtSection(extras.priorArt ?? []),
    `## Answer shape\n\n${SHAPE}\n\nDecisions:\n${decisions}`,
  ]
    .filter((section) => section !== "")
    .join("\n\n");
};
