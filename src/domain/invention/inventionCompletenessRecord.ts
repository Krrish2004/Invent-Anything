import type { CompletenessAnswer } from "./inventionCompletenessAnswer.js";

type AnswerEntry = CompletenessAnswer["requirements"][number];

/** A requirement that IA did not take as covered, as `uncoveredRequirements` lists it. */
interface Gap {
  readonly id: number;
  readonly note?: string;
}

const LEAD =
  "The verdict IA accepted for each requirement sentence of the goal, with the nodes and the tests the critic named for it. A requirement counts as covered only when the critic named a node of the tree and a test, so check a covered one by reading the tests it names.";

const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();

/** The names in backticks, each on one line and listed once; `none` for no name. */
const named = (names: readonly string[]): string => {
  const flat = names.map((name) => oneLine(name));
  const shown = [...new Set(flat)].filter((name) => name !== "");
  return shown.length === 0
    ? "none"
    : shown.map((name) => `\`${name}\``).join(", ");
};

/** The first note the critic gave in the entries, on one line; undefined when it gave none. */
const criticNote = (entries: readonly AnswerEntry[]): string | undefined =>
  entries.map(({ note }) => oneLine(note ?? "")).find((text) => text !== "");

/**
 * The Markdown record of a completeness check, kept as `.ia/briefs/critic-map.md`: one bullet per requirement, counted from 1, with its verdict, its sentence, the nodes and the tests that the answer's entries with its id name, and a note.
 * A requirement is `not covered` when `uncovered` holds its id, so the verdict is the one IA accepted and not the critic's claim. Its note is then the reason of that entry; else it is the critic's own note.
 */
export const completenessRecord = (
  sentences: readonly string[],
  answer: CompletenessAnswer,
  uncovered: readonly Gap[],
): string => {
  const bullets = sentences.flatMap((sentence, index) => {
    const id = index + 1;
    const entries = answer.requirements.filter((entry) => entry.id === id);
    const gap = uncovered.find((entry) => entry.id === id);
    const verdict = gap === undefined ? "covered" : "not covered";
    const note = gap?.note ?? criticNote(entries);
    return [
      `- R${id}, ${verdict}: ${sentence}`,
      `  - nodes: ${named(entries.flatMap((entry) => entry.nodes))}`,
      `  - tests: ${named(entries.flatMap((entry) => entry.tests))}`,
      ...(note === undefined ? [] : [`  - note: ${note}`]),
    ];
  });
  const sections = ["# Completeness map", LEAD, bullets.join("\n")];
  return `${sections.join("\n\n")}\n`;
};
