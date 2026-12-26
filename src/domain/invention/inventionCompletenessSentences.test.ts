import { describe, expect, it } from "vitest";
import {
  requirementSentences,
  uncheckedRequirements,
} from "./inventionCompletenessSentences.js";

/** A goal of `count` one-line sentences, joined by `separator`. */
const goalOf = (count: number, separator: string): string =>
  Array.from(
    { length: count },
    (_, at) => `Requirement number ${at + 1} holds.`,
  ).join(separator);

describe("requirementSentences", () => {
  it("ends a sentence at a full stop, an exclamation mark and a question mark", () => {
    const goal = "Boot in QEMU. Print OK! Does it halt? Yes";
    expect(requirementSentences(goal)).toEqual([
      "Boot in QEMU.",
      "Print OK!",
      "Does it halt?",
      "Yes",
    ]);
  });

  it("splits at a semicolon before white space or the end, and drops it", () => {
    expect(requirementSentences("no dependencies; no malloc;")).toEqual([
      "no dependencies",
      "no malloc",
    ]);
    const whole = "a;b stays whole";
    expect(requirementSentences(whole)).toEqual([whole]);
  });

  it("keeps a semicolon inside parentheses or a backtick span", () => {
    const list = "div (integer, truncating; by zero is an error), dup";
    expect(requirementSentences(`${list}; swap`)).toEqual([list, "swap"]);
    const code = "Compile `int main() { return 0; }` to x86.";
    expect(requirementSentences(code)).toEqual([code]);
    const asm = "Labels are `name:`, and `;` starts a comment; no macros.";
    expect(requirementSentences(asm)).toEqual([
      "Labels are `name:`, and `;` starts a comment",
      "no macros.",
    ]);
  });

  it("splits again after the parentheses close, and ignores a stray one", () => {
    const goal = "kfmt (%d; %x); pfa (init; free); a) first; b) second";
    expect(requirementSentences(goal)).toEqual([
      "kfmt (%d; %x)",
      "pfa (init; free)",
      "a) first",
      "b) second",
    ]);
  });

  it("keeps a dot inside a file name or a number", () => {
    const goal = "Parse kernel.c and v1.2 files at 3.5 MB/s.";
    expect(requirementSentences(goal)).toEqual([goal]);
  });

  it("does not end a sentence at e.g. or i.e.", () => {
    const goal =
      "Use prior art, e.g. musl, where it fits. Keep it small, i.e. under 2000 lines. E.g. this one stays whole.";
    expect(requirementSentences(goal)).toEqual([
      "Use prior art, e.g. musl, where it fits.",
      "Keep it small, i.e. under 2000 lines.",
      "E.g. this one stays whole.",
    ]);
  });

  it("drops fragments shorter than 3 characters or without a letter", () => {
    const noise = "A. 1234. ?! It runs.";
    expect(requirementSentences(noise)).toEqual(["It runs."]);
    expect(requirementSentences("")).toEqual([]);
    expect(requirementSentences(" \n -- \n 42.")).toEqual([]);
  });

  it("puts a sentence on one line and cuts it to 400 characters", () => {
    expect(requirementSentences("  Tabs\tand   spaces.  ")).toEqual([
      "Tabs and spaces.",
    ]);
    const long = `${"x".repeat(450)}.`;
    expect(requirementSentences(long)).toEqual(["x".repeat(400)]);
    const spaced = `${"x".repeat(399)} tail of the sentence`;
    expect(requirementSentences(spaced)).toEqual(["x".repeat(399)]);
  });

  it("returns at most 40 sentences", () => {
    for (const separator of ["\n", "\n\n", " "]) {
      const sentences = requirementSentences(goalOf(45, separator));
      expect(sentences).toHaveLength(40);
      expect(sentences[0]).toBe("Requirement number 1 holds.");
      expect(sentences.at(-1)).toBe("Requirement number 40 holds.");
    }
  });
});

describe("requirementSentences on a goal of several lines", () => {
  it("reads a single line break of any kind as a soft wrap", () => {
    const goal =
      "The kernel boots under QEMU and reports over the\nserial port. No libc.\r\n\r\nAll output goes to COM1";
    expect(requirementSentences(goal)).toEqual([
      "The kernel boots under QEMU and reports over the serial port.",
      "No libc.",
      "All output goes to COM1",
    ]);
    const wrapped = requirementSentences("First\nsecond\r\nthird\rlast");
    expect(wrapped).toEqual(["First second third last"]);
  });

  it("ends a sentence at a blank line", () => {
    const goal = "First paragraph\n\nSecond paragraph\r\n \r\nThird one";
    expect(requirementSentences(goal)).toEqual([
      "First paragraph",
      "Second paragraph",
      "Third one",
    ]);
  });

  it("ends a sentence at the end of a line that ends one", () => {
    const goal = "It boots.\nIt prints a banner;\nit halts";
    expect(requirementSentences(goal)).toEqual([
      "It boots.",
      "It prints a banner",
      "it halts",
    ]);
  });

  it("drops the list marker of a bullet and of a numbered item", () => {
    const goal =
      "The library has:\n- a pool allocator\n* a ring buffer\n  - a nested item\n1. Lex the source.\n12. Emit code.";
    expect(requirementSentences(goal)).toEqual([
      "The library has:",
      "a pool allocator",
      "a ring buffer",
      "a nested item",
      "Lex the source.",
      "Emit code.",
    ]);
  });

  it("joins the wrapped lines of a list item to it", () => {
    const goal =
      "Modules:\n- kfmt, which never writes\n  past size\n- pfa, the allocator\nover a bitmap";
    expect(requirementSentences(goal)).toEqual([
      "Modules:",
      "kfmt, which never writes past size",
      "pfa, the allocator over a bitmap",
    ]);
  });

  it("keeps a leading dash, star or number that is no list marker", () => {
    const lines = ["-fno-pie is passed", "1.5 MB of memory", "*bold* text"];
    expect(requirementSentences(lines.join("\n\n"))).toEqual(lines);
    // Without the blank lines they are one wrapped sentence.
    const wrapped = requirementSentences(lines.join("\n"));
    expect(wrapped).toEqual([lines.join(" ")]);
  });
});

describe("uncheckedRequirements", () => {
  it("is 0 for a goal of 40 sentences or fewer", () => {
    expect(uncheckedRequirements("")).toBe(0);
    expect(uncheckedRequirements("One sentence.")).toBe(0);
    expect(uncheckedRequirements(goalOf(40, "\n"))).toBe(0);
  });

  it("counts the sentences after the first 40", () => {
    expect(uncheckedRequirements(goalOf(41, " "))).toBe(1);
    expect(uncheckedRequirements(goalOf(42, "\n"))).toBe(2);
    expect(uncheckedRequirements(goalOf(70, "\n\n"))).toBe(30);
  });

  it("counts by the rules that split the sentences", () => {
    // Noise is no sentence, and a held semicolon ends none.
    const goal = `${goalOf(40, "\n")}\n- 1234.\n- div (a; b), dup; swap`;
    expect(requirementSentences(goal)).toHaveLength(40);
    expect(uncheckedRequirements(goal)).toBe(2);
  });
});
