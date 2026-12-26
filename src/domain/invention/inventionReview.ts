import { z } from "zod";
import type { Result } from "../result.js";
import { answerJsonSchema, parseAnswerJson } from "./inventionAnswerJson.js";

const SEVERITIES = ["blocker", "major", "minor"] as const;
/** Most characters of a finding's evidence quoted in a refusal. */
const MAX_EVIDENCE = 300;
/** Most characters of the refusal a builder reads. */
const MAX_BLOCKED = 3000;
const BLOCKED_FIRST = "The review panel blocked this build:";
const BLOCKED_LAST =
  "Fix each point, or show in code or in a test why it does not apply.";

/** One finding of a read-only reviewer. */
export const reviewFindingSchema = z.strictObject({
  severity: z
    .enum(SEVERITIES)
    .describe(
      "blocker: the work does not meet its contract or will make another node wrong, and you read the lines that show it; major: a real defect or gap that does not make the contract false; minor: an improvement",
    ),
  summary: z.string().min(1).max(400).describe("One sentence: what is wrong."),
  evidence: z
    .string()
    .min(1)
    .max(1000)
    .describe(
      "The contract sentence and the code or test that contradicts it, quoted.",
    ),
  file: z
    .string()
    .min(1)
    .max(1024)
    .exactOptional()
    .describe("Workspace-relative file the finding is in."),
  line: z.int().min(1).exactOptional().describe("1-based line in that file."),
  claim: z
    .int()
    .min(1)
    .exactOptional()
    .describe("Refutation only: the number of the claim this finding upholds."),
});

/** Parsed finding of a reviewer. */
export type ReviewFinding = z.output<typeof reviewFindingSchema>;

/** A reviewer's whole answer: its findings, at most 20. */
export const reviewAnswerSchema = z.strictObject({
  findings: z
    .array(reviewFindingSchema)
    .max(20)
    .describe("Most severe first; an empty list means nothing was found."),
});

/** Parsed answer of a reviewer. */
export type ReviewAnswer = z.output<typeof reviewAnswerSchema>;

/** The JSON Schema a reviewer's answer must follow, for claude's `--json-schema` option. */
export const reviewAnswerJsonSchema = (): Record<string, unknown> =>
  answerJsonSchema(reviewAnswerSchema);

/** Parse a reviewer's output into validated findings; the error is one short line. */
export const parseReviewAnswer = (text: string): Result<ReviewAnswer, string> =>
  parseAnswerJson(reviewAnswerSchema, text);

/** A finding with the lens of the reviewer that reported it. */
export interface LensFinding extends ReviewFinding {
  readonly lens: string;
}

/** Tag the findings of one reviewer with its lens. */
export const withLens = (
  lens: string,
  findings: readonly ReviewFinding[],
): LensFinding[] => findings.map((finding) => ({ ...finding, lens }));

/** The findings that send a build back to its builder. */
export const blockersOf = (findings: readonly LensFinding[]): LensFinding[] =>
  findings.filter((finding) => finding.severity === "blocker");

/**
 * The findings after a refutation. The blockers, in order, are claims 1 to n, as the refutation
 * brief numbers them. A blocker stays one only when `upheld` holds a blocker with its claim
 * number; every other blocker becomes major. Order and all other fields are kept, and an upheld
 * entry with a missing or unknown claim is ignored.
 */
export const applyRefutation = (
  findings: readonly LensFinding[],
  upheld: readonly ReviewFinding[],
): LensFinding[] => {
  const standing = new Set(
    upheld
      .filter((entry) => entry.severity === "blocker")
      .map((entry) => entry.claim),
  );
  let claim = 0;
  return findings.map((finding): LensFinding => {
    if (finding.severity !== "blocker") return finding;
    claim += 1;
    return standing.has(claim) ? finding : { ...finding, severity: "major" };
  });
};

const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();

const cut = (text: string, most: number): string =>
  text.length <= most ? text : `${text.slice(0, most - 1)}…`;

/** ` (<file>:<line>)`: only with a file, and the line only when the finding has one. */
const place = (finding: ReviewFinding): string => {
  if (finding.file === undefined) return "";
  const line = finding.line === undefined ? "" : `:${finding.line}`;
  return ` (${finding.file}${line})`;
};

const blockerLine = (blocker: LensFinding): string => {
  const evidence = cut(oneLine(blocker.evidence), MAX_EVIDENCE);
  return `- [${blocker.lens}] ${oneLine(blocker.summary)}${place(blocker)} Evidence: ${evidence}`;
};

/**
 * The refusal a builder reads as its attempt note: one line per blocker between a first and a
 * last line, at most 3000 characters. The blocker lines are cut, so the last line always stays.
 */
export const blockedMessage = (blockers: readonly LensFinding[]): string => {
  const room = MAX_BLOCKED - BLOCKED_FIRST.length - BLOCKED_LAST.length - 2;
  const points = cut(blockers.map(blockerLine).join("\n"), room);
  return [BLOCKED_FIRST, points, BLOCKED_LAST].join("\n");
};

const LABELS: Readonly<Record<ReviewFinding["severity"], string>> = {
  blocker: "unresolved blocker",
  major: "major",
  minor: "minor",
};

const limitationLine = (nodeId: string, finding: LensFinding): string =>
  `Node ${nodeId} review (${LABELS[finding.severity]}, ${finding.lens}): ${oneLine(finding.summary)}${place(finding)}`;

/**
 * The findings of a recorded build as limitation lines: blockers first (nothing resolved them),
 * then majors, then minors, in the given order within a severity.
 */
export const reviewLimitations = (
  nodeId: string,
  findings: readonly LensFinding[],
): string[] =>
  SEVERITIES.flatMap((severity) =>
    findings
      .filter((finding) => finding.severity === severity)
      .map((finding) => limitationLine(nodeId, finding)),
  );
