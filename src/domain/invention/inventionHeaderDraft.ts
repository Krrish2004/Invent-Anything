import type { CHeaderFacts } from "./inventionCHeader.js";
import {
  renderEnum,
  renderMacro,
  renderStruct,
  renderTypedef,
} from "./inventionHeaderDraftRender.js";
import {
  selectHeaderDefinitions,
  type HeaderSelection,
} from "./inventionHeaderDraftSelect.js";
import type { InventionKnowledge } from "./inventionLedger.js";

/** What a header draft is made from. */
export interface HeaderDraftInput {
  /** The title of the node the draft is for. */
  readonly title: string;
  /** The header as it is cited: the path to name, the sha256 of its bytes and its size. */
  readonly header: {
    readonly path: string;
    readonly sha256: string;
    readonly bytes: number;
  };
  /** What the header declares. */
  readonly facts: CHeaderFacts;
  /** The definitions to keep: identifiers, or a prefix followed by `*`. Without names every definition is kept. */
  readonly names?: readonly string[];
}

/** A knowledge draft, the questions the header leaves open, and the number of definitions the draft states. */
export type HeaderDraft = Required<InventionKnowledge> & {
  readonly gaps: string[];
  readonly stated: number;
};

const TEXT_LIMIT = 4000;
const GAP_LIMIT = 2000;
const REFERENCE_LIMIT = 2000;
/** Names listed in one gap. */
const NAMED = 8;
const NO_CONSTANT = "No constant of the header was selected.";
const NO_STRUCTURE = "No structure of the header was selected.";

const cap = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;

const definitions = (count: number): string =>
  `${count} ${count === 1 ? "definition" : "definitions"}`;

/** One definition as a draft writes it. */
interface Entry {
  /** The 1-based line where it starts in the header. */
  readonly line: number;
  /** What a later gather can select it by. */
  readonly name: string;
  /** The definition as C, on one line. */
  readonly text: string;
}

/**
 * Two lists of one header as one list in header order. Each list keeps its own order, in which the
 * extractor puts a nested struct before its parent; on one line the first list goes first.
 */
const merge = (first: readonly Entry[], second: readonly Entry[]): Entry[] => {
  const merged: Entry[] = [];
  let taken = 0;
  for (const entry of first) {
    let other = second[taken];
    while (other !== undefined && other.line < entry.line) {
      merged.push(other);
      taken += 1;
      other = second[taken];
    }
    merged.push(entry);
  }
  return [...merged, ...second.slice(taken)];
};

/** The constants of a selection: its macros and its enums. */
const constantsOf = (selection: HeaderSelection): Entry[] =>
  merge(
    selection.macros.map((macro) => ({
      line: macro.line,
      name: macro.name,
      text: renderMacro(macro),
    })),
    selection.enums.map(({ enumeration, only }) => ({
      line: enumeration.line,
      name: enumeration.name ?? `enum at line ${enumeration.line}`,
      text: renderEnum(enumeration, only),
    })),
  );

/** The layouts of a selection: its structs and unions, and its typedefs. */
const layoutsOf = (selection: HeaderSelection): Entry[] =>
  merge(
    selection.structs.map((struct) => ({
      line: struct.line,
      name: struct.name ?? `${struct.kind} at line ${struct.line}`,
      text: renderStruct(struct),
    })),
    selection.typedefs.map((typedef) => ({
      line: typedef.line,
      name: typedef.name,
      text: renderTypedef(typedef),
    })),
  );

/** A knowledge text and what became of the definitions offered for it. */
interface Fitted {
  readonly text: string;
  /** How many definitions the text holds. */
  readonly stated: number;
  /** The names of the definitions that did not fit. */
  readonly left: readonly string[];
}

/**
 * A knowledge text filled with definitions in their order, one on a line. A definition that no
 * longer fits is left out whole, never cut, and the ones after it are still tried. A text that
 * would be empty is `none`, because a knowledge text may not be blank.
 */
const fit = (entries: readonly Entry[], none: string): Fitted => {
  const lines: string[] = [];
  const left: string[] = [];
  let room = TEXT_LIMIT;
  for (const { name, text } of entries) {
    const cost = text.length + (lines.length > 0 ? 1 : 0);
    if (cost > room) {
      left.push(name);
    } else {
      lines.push(text);
      room -= cost;
    }
  }
  return {
    text: lines.length > 0 ? lines.join("\n") : none,
    stated: lines.length,
    left,
  };
};

/** The gap that names the functions of a header: a draft states no function body. */
const functionsGap = (heads: readonly string[]): string[] => {
  if (heads.length === 0) return [];
  const names = heads
    .slice(0, NAMED)
    .map((head) => /(\w+)\s*\(/u.exec(head)?.[1] ?? head);
  const more = heads.length > NAMED ? ` and ${heads.length - NAMED} more` : "";
  return [`function bodies are not read: ${names.join(", ")}${more}`];
};

/** The gap that names the first definitions that did not fit in their text. */
const leftGap = (left: readonly string[]): string[] => {
  if (left.length === 0) return [];
  const names = left.slice(0, NAMED).join(", ");
  return [
    `${definitions(left.length)} did not fit: ${names}; gather again with names`,
  ];
};

/**
 * Draft a node's knowledge from what a C header declares, each definition as C that a builder can
 * copy: the macros and enums are what it does, the structs, unions and typedefs how it works. The
 * header is the one source, cited as observed with its path and sha256. With `names` only the
 * definitions they select are stated; a name that fits nothing, the definitions that did not fit
 * in 4000 characters, and the functions of the header become gaps.
 */
export const draftKnowledgeFromHeader = (
  input: HeaderDraftInput,
): HeaderDraft => {
  const { title, facts } = input;
  const { path, sha256, bytes } = input.header;
  const names = input.names ?? [];
  const selection = selectHeaderDefinitions(facts, names);
  const does = fit(constantsOf(selection), NO_CONSTANT);
  const works = fit(layoutsOf(selection), NO_STRUCTURE);
  const stated = does.stated + works.stated;
  const gaps = [
    ...selection.unmatched.map(
      (name) => `names: nothing in the header matches ${name}`,
    ),
    ...leftGap([...does.left, ...works.left]),
    ...functionsGap(facts.functions),
  ];
  const file = `${path} (sha256 ${sha256}, ${bytes} bytes)`;
  const cited = `${path} sha256 ${sha256} (${bytes} bytes): ${definitions(stated)}`;
  const named = names.length === 0 ? "" : `, names ${names.join(", ")}`;
  const reference = cap(`${cited}${named}`, REFERENCE_LIMIT);
  return {
    what_it_is: cap(
      `${title}: ${stated} of ${selection.total} definitions of the C header ${file}, copied as written.`,
      TEXT_LIMIT,
    ),
    what_it_does: does.text,
    how_it_works: works.text,
    sources: [{ basis: "observed", reference }],
    gaps: gaps.map((gap) => cap(gap, GAP_LIMIT)),
    stated,
  };
};
