import { KERNEL_EXPECT, ownsKernelMain } from "./inventionBootTestCommand.js";
import { colocatedTestFile } from "./inventionColocatedTestPath.js";

/** Structural copy of the application's source description. */
export interface SourceDescription {
  readonly path: string;
  readonly doc: string | null;
  readonly exports: readonly {
    readonly signature: string;
    readonly doc: string | null;
  }[];
  readonly imports: readonly string[];
}

/** A buildable decision made from code that already exists. */
export interface SourceDecision {
  kind: "buildable";
  interface: string;
  approach: string;
  test_plan: string;
  estimated_loc: number;
  depends_on: string[];
  files: string[];
  prior_art: string;
}

const firstSentence = (text: string): string => {
  const flat = text.replace(/\s+/gu, " ").trim();
  const end = /[.!?](?:\s|$)/u.exec(flat);
  return end === null ? flat : flat.slice(0, end.index + 1);
};

/**
 * The test to add for a source file that has none: the test file IA expects for it (`tests/test_x.c`
 * for `src/x.c`, `tests/boot_x.c` for `arch/x.c`), the real kernel's expect file for `src/kmain.c`,
 * else the plain `.test` name beside the file.
 */
const colocated = (path: string): string => {
  const expected = colocatedTestFile(path);
  if (expected !== null) return expected;
  if (ownsKernelMain([path])) return KERNEL_EXPECT;
  const dot = path.lastIndexOf(".");
  const slash = path.lastIndexOf("/");
  return dot > slash && dot > 0
    ? `${path.slice(0, dot)}.test${path.slice(dot)}`
    : `${path}.test`;
};

/** Build a buildable decision for an existing source file. */
export const decisionFromSource = (
  description: SourceDescription,
  placement: { readonly depends_on: readonly string[] },
  tests: readonly string[],
  loc: number,
): SourceDecision => {
  const signatures = description.exports.map((e) => e.signature).join("; ");
  const summary = [description.doc, ...description.exports.map((e) => e.doc)]
    .map((doc) => (doc === null ? "" : firstSentence(doc)))
    .find((doc) => doc.length > 0);
  const approach = `Implemented in ${description.path}${
    summary === undefined ? "." : `: ${summary}`
  }`;
  return {
    kind: "buildable",
    interface: signatures === "" ? "No exports" : signatures.slice(0, 4000),
    approach: approach.slice(0, 4000),
    test_plan:
      tests.length > 0
        ? `Tests: ${tests.join(", ")}`.slice(0, 4000)
        : `No tests discovered; add ${colocated(description.path)}.`,
    estimated_loc: Math.min(120, Math.max(1, Math.trunc(loc))),
    depends_on: [...placement.depends_on],
    files: [description.path],
    prior_art: "existing code adopted by adopt_invention",
  };
};
