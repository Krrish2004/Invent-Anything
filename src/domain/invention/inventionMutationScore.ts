import { z } from "zod";

/** One surviving mutant a person judged equivalent or harmless, with the reason. */
export const inventionMutationIgnoreSchema = z.strictObject({
  file: z.string().min(1).max(1024).describe("Workspace-relative file."),
  line: z.int().min(1).describe("1-based line the mutant changed."),
  operator: z.string().min(1).max(64).describe("Operator of the mutant."),
  column: z
    .int()
    .min(1)
    .exactOptional()
    .describe(
      "1-based column of the exact site; without it the entry matches every site of the operator on the line.",
    ),
  reason: z.string().min(1).max(500).describe("Why this mutant may survive."),
});

/** Where a mutant sits; `column` is absent on survivors recorded before columns existed. */
export interface MutantSite {
  readonly file: string;
  readonly line: number;
  readonly operator: string;
  readonly column?: number | undefined;
}

/** A mutation run with its surviving mutants. */
export interface MutationScoreInput {
  readonly mutants: number;
  readonly killed: number;
  readonly survivors: readonly MutantSite[];
}

/** Whether an ignore entry covers a survivor: same line and operator, and the same column when the entry names one. */
export const isIgnored = (
  survivor: MutantSite,
  ignore: readonly MutantSite[],
): boolean =>
  ignore.some(
    (i) =>
      i.file === survivor.file &&
      i.line === survivor.line &&
      i.operator === survivor.operator &&
      (i.column === undefined || i.column === survivor.column),
  );

/** Drop ignored survivors from the mutant count; killed is untouched. */
export const scoreWithIgnored = (
  run: MutationScoreInput,
  ignore: readonly MutantSite[],
): { mutants: number; killed: number; ignored: number } => {
  const ignored = run.survivors.filter((s) => isIgnored(s, ignore)).length;
  return { mutants: run.mutants - ignored, killed: run.killed, ignored };
};
