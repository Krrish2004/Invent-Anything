import { parentGlue } from "./inventionBrief.js";
import {
  briefDecisionSection,
  briefNodeSection,
  briefUpstreamSection,
} from "./inventionBriefSections.js";
import type { InventionLedger } from "./inventionLedger.js";
import type { ReviewLens } from "./inventionReviewConfig.js";
import type { InventionNodeStatus } from "./inventionStatus.js";

/** One blocker a reviewer claimed: its lens, what is wrong, and the lines that show it. */
export interface ReviewClaim {
  readonly lens: string;
  readonly summary: string;
  readonly evidence: string;
  readonly file?: string;
  readonly line?: number;
}

/** What a review or refutation brief is written from: the node, and the files and test command of its build. */
export interface ReviewBriefInput {
  readonly ledger: InventionLedger;
  readonly statuses: ReadonlyMap<string, InventionNodeStatus>;
  readonly nodeId: string;
  readonly files: readonly string[];
  readonly testFiles: readonly string[];
  readonly testCommand: readonly string[];
  /** The blockers of the node's previous attempt, for the reviewers to check again. */
  readonly previous?: readonly ReviewClaim[];
}

/** The limits of a review answer that the brief states; they mirror the review answer schema. */
const MAX_FINDINGS = 20;
const SUMMARY_LIMIT = 400;
const EVIDENCE_LIMIT = 1000;
const LENS_LIMIT = 32;
const PATH_LIMIT = 1024;

const ROLE =
  "You are a read-only reviewer for IA. Read the files named below with Read, Glob and Grep. You cannot run anything, so judge by reading. Judge only this node: the sections from `# Node` to `## Upstream nodes` are its contract, as its builder saw it.";

const CONTRACT_TASK =
  "Compare the Goal, Interface, Approach and Test plan with the files. Report an exported name or signature that differs from the Interface. Report behaviour the contract requires that the code lacks. Report a planned file that is missing or empty, and an implementation file under What was built that the Planned files do not name.";

const INTERFACES_TASK =
  "For every import, include or call into a file of another node, read that node's source and check the use: argument order, types, units, error results and ownership. Read the test files too. Report a wrong use as a blocker. Report the use of another node's file as major when that node is neither under Depends on nor among the Upstream nodes: the planner must declare it.";

const FACTS_TASK =
  "List the facts about hardware, file formats, protocols and external tools that the code relies on: register addresses and bit layouts, magic numbers, struct layouts, opcodes, command-line options, exit codes. Look for the source of each one in the Sources under Knowledge, in a comment that cites a document, or in an upstream node. Report a fact that contradicts its cited source as a blocker. Report a fact with no cited source as major: such facts must come from a source, not from memory.";

const COVERAGE_TASK =
  "List the behaviours the Interface, Approach and Test plan promise: each exported function, each error case, each boundary. For each one, find a test that would fail if the behaviour were wrong. Report a case the Test plan names that has no test as a blocker. Report any other untested behaviour as major, and a test that cannot fail as major.";

const REFUTE_TASK =
  "Each claim below says that this build must not be recorded. Try to refute each one by reading the files it names and the contract. A claim stands only if the lines you read show it.";

const LENS_TASKS: Readonly<Record<ReviewLens, string>> = {
  contract: CONTRACT_TASK,
  interfaces: INTERFACES_TASK,
  facts: FACTS_TASK,
  coverage: COVERAGE_TASK,
};

const SEVERITY = `## Severity

- blocker: the work does not meet its contract or will make another node wrong, and you read the lines that show it.
- major: a real defect or gap that does not make the contract false.
- minor: an improvement.

When unsure, report major. An empty findings list is a valid answer.`;

const EXAMPLE_SUMMARY = "One sentence: what is wrong.";
const EXAMPLE_EVIDENCE =
  "The contract sentence and the code or test that contradicts it, quoted.";

/** The answer example as JSON: one finding whose first fields are `head`. */
const answerExample = (head: Readonly<Record<string, unknown>>): string => {
  const finding = {
    ...head,
    summary: EXAMPLE_SUMMARY,
    evidence: EXAMPLE_EVIDENCE,
    file: "src/x.ts",
    line: 12,
  };
  return JSON.stringify({ findings: [finding] }, null, 2);
};

const LAST_LINE = "Print only the JSON answer as your final output.";

const REVIEW_ANSWER = `## Answer shape\n\n${answerExample({ severity: "major" })}\n\n\`severity\` is \`blocker\`, \`major\` or \`minor\`. \`file\` (workspace-relative) and \`line\` (1-based) are optional. List the most severe findings first, at most ${MAX_FINDINGS}, each \`summary\` within ${SUMMARY_LIMIT} characters and each \`evidence\` within ${EVIDENCE_LIMIT}. ${LAST_LINE}`;

const REFUTE_ANSWER = `## Answer shape\n\n${answerExample({ severity: "blocker", claim: 1 })}\n\nReturn one finding with severity blocker and \`claim\` set to the claim's number for each claim that still stands after you tried to refute it, with the lines you read as evidence. Leave out every claim you refuted or could not confirm in the files; an empty findings list means that no claim stands. ${LAST_LINE}`;

/** Text on one line, cut to `limit` characters, so a claim cannot break the numbered list. */
const oneLine = (text: string, limit: number): string =>
  text.replace(/\s+/gu, " ").trim().slice(0, limit);

const pathList = (paths: readonly string[]): string =>
  paths.length === 0
    ? "none named"
    : paths.map((path) => `\`${path}\``).join(", ");

const builtSection = (input: ReviewBriefInput): string =>
  [
    "## What was built",
    "",
    `- Implementation files: ${pathList(input.files)}`,
    `- Test files: ${pathList(input.testFiles)}`,
    `- Test command (an argv list, as JSON): ${JSON.stringify(input.testCommand)}`,
  ].join("\n");

const claimLine = (claim: ReviewClaim, index: number): string => {
  const line = claim.line === undefined ? "" : `:${claim.line}`;
  const where =
    claim.file === undefined
      ? ""
      : ` (${oneLine(claim.file, PATH_LIMIT)}${line})`;
  return `${index + 1}. [${oneLine(claim.lens, LENS_LIMIT)}] ${oneLine(claim.summary, SUMMARY_LIMIT)}${where}\n   Evidence: ${oneLine(claim.evidence, EVIDENCE_LIMIT)}`;
};

const previousSection = (previous: readonly ReviewClaim[] = []): string =>
  previous.length === 0
    ? ""
    : `## Blockers reported on the previous attempt\n\nThe previous attempt at this node was blocked for the points below. Check whether each one is resolved, and report it again only if it still holds.\n\n${previous.map(claimLine).join("\n")}`;

const claimsSection = (claims: readonly ReviewClaim[]): string =>
  `## Claims\n\n${claims.length === 0 ? "None." : claims.map(claimLine).join("\n")}`;

/** The parts in which a review brief and a refutation brief differ. */
interface BriefParts {
  readonly heading: (subject: string) => string;
  readonly task: string;
  readonly claims: string;
  readonly answer: string;
}

const briefOf = (input: ReviewBriefInput, parts: BriefParts): string => {
  const { ledger, statuses, nodeId } = input;
  const node = Object.hasOwn(ledger.nodes, nodeId)
    ? ledger.nodes[nodeId]
    : undefined;
  if (node === undefined) return `# Node ${nodeId} does not exist`;
  return [
    parts.heading(`node ${node.node_id}: ${node.title}`),
    ROLE,
    `## Your task\n\n${parts.task}`,
    briefNodeSection(node),
    briefDecisionSection(node),
    ...parentGlue(ledger, nodeId),
    briefUpstreamSection(ledger, statuses, node),
    builtSection(input),
    parts.claims,
    SEVERITY,
    parts.answer,
  ]
    .filter((section) => section !== "")
    .join("\n\n");
};

/** The Markdown brief that asks a read-only reviewer to read one built node through one lens. */
export const reviewBrief = (
  lens: ReviewLens,
  input: ReviewBriefInput,
): string =>
  briefOf(input, {
    heading: (subject) => `# Review ${subject} (${lens} lens)`,
    task: LENS_TASKS[lens],
    claims: previousSection(input.previous),
    answer: REVIEW_ANSWER,
  });

/** The Markdown brief that asks a read-only reviewer to refute the blockers claimed for one built node. */
export const refuteBrief = (
  input: ReviewBriefInput,
  claims: readonly ReviewClaim[],
): string =>
  briefOf(input, {
    heading: (subject) => `# Refute the blockers claimed for ${subject}`,
    task: REFUTE_TASK,
    claims: claimsSection(claims),
    answer: REFUTE_ANSWER,
  });
