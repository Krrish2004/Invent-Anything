import {
  scanCFile,
  type CommentFragment,
  type ScanLine,
} from "./inventionLiteralAuditScan.js";

/**
 * One hardware literal the audit flags: where it is, what it is written as, and why. `literal` is
 * the text as written, or the citation itself for a `bad_citation`; `detail` explains a bad
 * citation. `line` is 1-based.
 */
export interface LiteralFinding {
  readonly path: string;
  readonly line: number;
  readonly literal: string;
  readonly kind: "hex" | "helper_argument" | "bad_citation";
  readonly detail?: string;
}

/**
 * One C file to audit and the workspace's reference files: for each, the path `isReferencePath`
 * takes it by (for example `refs/virtio_gpu.h`) and the number of lines it has.
 */
export interface LiteralAuditInput {
  readonly path: string;
  readonly text: string;
  readonly references: ReadonlyMap<string, number>;
}

/** A finding with the column it was found at, so the findings of one line can be put in order. */
interface Positioned {
  readonly column: number;
  readonly finding: LiteralFinding;
}

/** A citation of a reference file: `refs/<path>:<line>` or `refs/<path>:<from>-<to>`, with the optional `./` prefix `inventionReferences.ts` allows; a token that continues another path or word is not one. */
const CITATION =
  /(?<![A-Za-z0-9_./-])(?:\.\/)?(refs\/[A-Za-z0-9_./-]+):(\d+)(?:-(\d+))?/gu;
const FROM_BRIEF = /\bfrom the brief\b/iu;
const NOT_DEVICE_FACT = /\bnot a device fact\b/iu;
/** The port, MSR and MMIO helpers, as `inventionMutantHardware.ts` names them. */
const HELPER_CALL =
  /\b(?:(?:in|out)s?[bwl]|io_wait|(?:rd|wr)msr|mmio_(?:read|write)(?:8|16|32|64))\s*\(/gu;
/** An integer literal in any base, with an optional `u`/`l` suffix, not part of a longer word. */
const INTEGER =
  /(?<![0-9A-Za-z_.])(?:0[xX][0-9a-fA-F]+|0[bB][01]+|0[0-7]*|[1-9][0-9]*|0)(?:[uU]?[lL]{0,2}|[lL]{1,2}[uU]?)?(?![0-9A-Za-z_.])/gu;
const INCLUDE_LINE = /^\s*#\s*include\b/u;

/** True for a `.c` or `.h` file under `arch/` or `drivers/` at the workspace root; a leading `./` is dropped. */
export const isHardwareSourcePath = (path: string): boolean => {
  const plain = path.replace(/^(?:\.\/)+/u, "");
  return /^(?:arch|drivers)\//u.test(plain) && /\.(?:c|h)$/u.test(plain);
};

/** An integer literal without its `u` and `l` suffix. */
const stripSuffix = (literal: string): string =>
  literal.replace(/(?:[uU][lL]{0,2}|[lL]{1,2}[uU]?)$/u, "");

/** True when the digits of one base name a value above 1. */
const digitsAboveOne = (digits: string): boolean => {
  const trimmed = digits.replace(/^0+/u, "");
  if (trimmed.length > 1) return true;
  return trimmed.length === 1 && trimmed !== "0" && trimmed !== "1";
};

/** True when an integer literal is above 1, in whatever base it is written. */
const aboveOne = (literal: string): boolean => {
  const body = stripSuffix(literal);
  if (/^0[xXbB]/u.test(body)) return digitsAboveOne(body.slice(2));
  if (body.startsWith("0")) return digitsAboveOne(body.slice(1));
  return digitsAboveOne(body);
};

/** True for a hexadecimal literal of three or more hex digits that is no mask: a mask is a value whose plus one is a power of two. */
const isHexFact = (literal: string): boolean => {
  const body = stripSuffix(literal);
  if (!/^0[xX]/u.test(body)) return false;
  const digits = body.slice(2);
  if (digits.length < 3) return false;
  const value = BigInt(`0x${digits}`);
  return (value & (value + 1n)) !== 0n;
};

/** The offset of the `)` that closes the `(` at `open`, or -1 when the line holds no closing one. */
const matchingParen = (code: string, open: number): number => {
  for (let at = open, depth = 0; at < code.length; at += 1) {
    const c = code.charAt(at);
    if (c === "(") depth += 1;
    else if (c === ")") {
      depth -= 1;
      if (depth === 0) return at;
    }
  }
  return -1;
};

/**
 * What one comment fragment holds: whether it carries a marker (a citation of a reference file
 * that exists, or one of the two word markers) and the bad citations in it, each a file that is not
 * a reference or lines that do not exist. A bad citation covers nothing; a marker does.
 */
const fragmentScan = (
  input: LiteralAuditInput,
  line: number,
  fragment: CommentFragment,
): { marker: boolean; findings: Positioned[] } => {
  const findings: Positioned[] = [];
  let marker =
    FROM_BRIEF.test(fragment.text) || NOT_DEVICE_FACT.test(fragment.text);
  for (const match of fragment.text.matchAll(CITATION)) {
    const cited = match[1];
    const fromText = match[2];
    if (cited === undefined || fromText === undefined) continue;
    const toText = match[3];
    const from = Number(fromText);
    const to = toText === undefined ? from : Number(toText);
    const total = input.references.get(cited);
    const column = fragment.at + (match.index ?? 0);
    const where = { path: input.path, line, literal: match[0] };
    if (total === undefined)
      findings.push({
        column,
        finding: {
          ...where,
          kind: "bad_citation",
          detail: `${cited} is not a reference file of the workspace`,
        },
      });
    else if (from < 1 || to > total || from > to)
      findings.push({
        column,
        finding: {
          ...where,
          kind: "bad_citation",
          detail: `${cited} has ${total} lines`,
        },
      });
    else marker = true;
  }
  return { marker, findings };
};

/** The hex and helper-argument findings of one line of code. */
const literalFindings = (
  input: LiteralAuditInput,
  line: number,
  code: string,
): Positioned[] => {
  const found: Positioned[] = [];
  const calls: [number, number][] = [];
  for (const match of code.matchAll(HELPER_CALL)) {
    const open = (match.index ?? 0) + match[0].length - 1;
    const close = matchingParen(code, open);
    calls.push([open, close < 0 ? code.length : close]);
  }
  for (const match of code.matchAll(INTEGER)) {
    const at = match.index ?? 0;
    const literal = match[0];
    if (!aboveOne(literal)) continue;
    const inCall = calls.some(([from, to]) => at >= from && at < to);
    if (inCall)
      found.push({
        column: at,
        finding: { path: input.path, line, literal, kind: "helper_argument" },
      });
    else if (isHexFact(literal))
      found.push({
        column: at,
        finding: { path: input.path, line, literal, kind: "hex" },
      });
  }
  return found;
};

/** How many findings the sentence lists before it says `and <m> more`. */
export const LITERAL_AUDIT_LISTED = 5;

/**
 * The literals of one C file that name no source, in line order: a hexadecimal literal of three or
 * more digits that is no mask, an integer above 1 passed to a port, MSR or MMIO helper, and a
 * citation of a reference file that is not there or has no such line. A literal is left alone when
 * a marker covers its line: a citation of a reference file that exists, the words `from the brief`,
 * or the words `not a device fact`, in a comment on the line or in a comment-only line above it up
 * to the next blank line. Preprocessor lines are code, except `#include`; assembly is not read.
 */
export const auditLiterals = (input: LiteralAuditInput): LiteralFinding[] => {
  const lines: ScanLine[] = scanCFile(input.text);
  const raw = input.text.replaceAll("\r\n", "\n").split("\n");
  const findings: LiteralFinding[] = [];
  let coveredUntil = -1;
  for (const [index, line] of lines.entries()) {
    const number = index + 1;
    // Blankness is read from the raw line: `code` blanks string literals, so a line
    // inside a spliced string, or one of only a string, would look blank and cut the
    // cover of a comment-only marker short. `scanCFile` emits at most one line per
    // `\n`, so `raw[index]` is the raw line of `lines[index]`.
    if (raw[index]?.trim() === "" && line.comments.length === 0) {
      coveredUntil = -1;
      continue;
    }
    const commentOnly = line.code.trim() === "";
    let onLine = false;
    let above = false;
    const found: Positioned[] = [];
    for (const fragment of line.comments) {
      const scanned = fragmentScan(input, number, fragment);
      found.push(...scanned.findings);
      if (scanned.marker) {
        if (commentOnly) above = true;
        else onLine = true;
      }
    }
    const covered = onLine || coveredUntil >= number;
    if (!commentOnly && !covered && !INCLUDE_LINE.test(line.code))
      found.push(...literalFindings(input, number, line.code));
    found.sort((a, b) => a.column - b.column);
    for (const entry of found) findings.push(entry.finding);
    if (commentOnly && above) coveredUntil = Number.POSITIVE_INFINITY;
  }
  return findings;
};

/** The one sentence a build's literal audit says, or undefined when there is no finding. */
export const literalAuditSentence = (
  findings: readonly LiteralFinding[],
): string | undefined => {
  if (findings.length === 0) return undefined;
  const listed = findings
    .slice(0, LITERAL_AUDIT_LISTED)
    .map((finding) =>
      finding.kind === "bad_citation"
        ? `${finding.path}:${finding.line} cites ${finding.literal}: ${finding.detail ?? ""}`
        : `${finding.path}:${finding.line} ${finding.literal}`,
    )
    .join(", ");
  const rest = findings.length - LITERAL_AUDIT_LISTED;
  const more = rest > 0 ? ` and ${rest} more` : "";
  return `${findings.length} literal(s) in driver code name no source: ${listed}${more} Take each value from a generated header under refs/gen/, or put a comment with its source on the line: refs/<file>:<line>, from the brief, or not a device fact.`;
};
