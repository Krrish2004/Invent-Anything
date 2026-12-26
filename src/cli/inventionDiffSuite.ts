import { glob, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";

import {
  REPORT_MAX_MISMATCHES,
  compareRuns,
  type DiffMismatch,
  type DiffRun,
} from "../domain/invention/inventionDiff.js";
import {
  classifyCases,
  parseExpectedFailures,
  type ExpectedFailure,
  type SuiteCase,
} from "../domain/invention/inventionDiffExpectedFailures.js";
import {
  formatGoldenProblems,
  goldenCases,
} from "../domain/invention/inventionDiffGolden.js";
import type { DiffPlan } from "../domain/invention/inventionDiffPlan.js";
import type { StageSpec } from "../domain/invention/inventionDiffStages.js";
import { formatSuiteReport } from "../domain/invention/inventionDiffSuiteReport.js";
import { summaryLines } from "../domain/invention/inventionDiffSummary.js";
import { err, ok, type Result } from "../domain/result.js";
import {
  readExpectations,
  type Expectations,
} from "./inventionDiffGoldenFiles.js";
import { checkDiffManifest } from "./inventionDiffManifestFiles.js";
import { runDiffCommand } from "./inventionDiffRunner.js";
import { attributeStage } from "./inventionDiffStageRuns.js";

/** The suite runner of `invention-diff`: a run with golden files, an expected-failures list, a manifest, a summary or stages. */

export const MAX_CORPUS_FILES = 2000;
/** The largest expected-failures list that is read; a list for 2000 cases is far smaller. */
const LIST_MAX_BYTES = 4 * 1024 * 1024;
const NO_REFERENCE = "give exactly one of --oracle and --expected-ext";

/** The regular files matching a glob relative to the current directory, sorted. */
export const corpusFiles = async (pattern: string): Promise<string[]> => {
  const matches: string[] = [];
  for await (const path of glob(pattern, { cwd: process.cwd() })) {
    if ((await stat(path)).isFile()) matches.push(path);
  }
  return matches.sort();
};

/** What every subject run is compared with: the command of an oracle, or the expected runs read from the golden files. */
type Reference =
  | { readonly kind: "oracle"; readonly argv: readonly string[] }
  | { readonly kind: "expected"; readonly expectations: Expectations };

/** The cases of a run in corpus order, or the text that says why none can run. */
const suiteCases = async (
  plan: DiffPlan,
  corpus: string,
): Promise<Result<string[], string>> => {
  const files = await corpusFiles(corpus);
  const suffix = plan.expectedExt;
  const inputs = suffix === undefined ? files : goldenCases(files, suffix);
  // The list and the manifest are data of the run and never cases, also when the glob matches them.
  const own = [plan.expectedFailures, plan.manifest].flatMap((path) =>
    path === undefined ? [] : [resolve(path)],
  );
  const cases = inputs.filter((file) => !own.includes(resolve(file)));
  if (cases.length === 0) return err(`the corpus ${corpus} matched no file`);
  if (cases.length > MAX_CORPUS_FILES)
    return err(
      `the corpus ${corpus} matched ${cases.length} files; the limit is ${MAX_CORPUS_FILES}`,
    );
  return ok(cases);
};

/** The reference of a run, or the text to print. In golden mode every expected file is read here, before any case runs. */
const referenceOf = async (
  plan: DiffPlan,
  cases: readonly string[],
): Promise<Result<Reference, string>> => {
  if (plan.expectedExt !== undefined) {
    const expectations = await readExpectations(cases, plan.expectedExt);
    if (!expectations.ok)
      return err(formatGoldenProblems(expectations.error, cases.length));
    return ok({ kind: "expected", expectations: expectations.value });
  }
  if (plan.oracle === undefined) return err(NO_REFERENCE);
  return ok({ kind: "oracle", argv: plan.oracle });
};

/** The text of a suite that differs from its manifest; null without a manifest and for one that holds. */
const manifestProblem = async (
  plan: DiffPlan,
  cases: readonly string[],
  reference: Reference,
): Promise<string | null> => {
  if (plan.manifest === undefined) return null;
  const golden =
    reference.kind === "expected" ? reference.expectations.files : [];
  return checkDiffManifest(plan.manifest, [...cases, ...golden]);
};

/** The entries of the expected-failures list, none for a run without a list, or the text that says why the list cannot be used. */
const listedFailures = async (
  path: string | undefined,
): Promise<Result<ExpectedFailure[], string>> => {
  if (path === undefined) return ok([]);
  const unreadable = err(`cannot read the expected-failures list ${path}`);
  try {
    const found = await stat(path);
    if (!found.isFile()) return unreadable;
    if (found.size > LIST_MAX_BYTES)
      return err(
        `the expected-failures list ${path} is larger than ${LIST_MAX_BYTES} bytes`,
      );
    const listed = parseExpectedFailures(await readFile(path, "utf8"));
    return listed.ok ? listed : err(`${path}: ${listed.error}`);
  } catch {
    return unreadable;
  }
};

/** The run that the expected files of a case describe. `readExpectations` gives one for every case or fails the run, so the error marks a mistake of the caller. */
const expectedOf = async (
  expectations: Expectations,
  file: string,
): Promise<DiffRun> => {
  const expected = expectations.runs.get(file);
  if (expected === undefined)
    throw new Error(`no expected run was read for ${file}`);
  return expected;
};

/**
 * Run one case. Against an oracle the subject and the oracle run at the same time, and both runs
 * have ended before a failure to start either is thrown again, so no child is left running.
 */
const runCase = async (
  plan: DiffPlan,
  reference: Reference,
  file: string,
): Promise<SuiteCase> => {
  const input = { file, stdin: plan.stdin, timeoutMs: plan.timeoutMs };
  const [subject, other] = await Promise.allSettled([
    runDiffCommand({ ...input, argv: plan.subject, role: "subject" }),
    reference.kind === "oracle"
      ? runDiffCommand({ ...input, argv: reference.argv, role: "oracle" })
      : expectedOf(reference.expectations, file),
  ]);
  if (subject.status === "rejected") throw subject.reason;
  if (other.status === "rejected") throw other.reason;
  const reason = compareRuns(subject.value, other.value);
  if (reason === null) return { file, mismatch: null };
  const runs = { subject: subject.value, oracle: other.value };
  return { file, mismatch: { file, reason, ...runs } };
};

/** Run the cases one after another, in corpus order. */
const runCases = async (
  plan: DiffPlan,
  reference: Reference,
  files: readonly string[],
): Promise<SuiteCase[]> => {
  const cases: SuiteCase[] = [];
  for (const file of files) cases.push(await runCase(plan, reference, file));
  return cases;
};

/** The stage line of each failing case that has a block in the report, by corpus file; the cases are taken one after another. */
const stageLinesOf = async (
  plan: DiffPlan,
  stages: readonly StageSpec[],
  failures: readonly DiffMismatch[],
): Promise<Map<string, string>> => {
  const lines = new Map<string, string>();
  for (const { file, oracle } of failures.slice(0, REPORT_MAX_MISMATCHES)) {
    const input = { file, stdin: plan.stdin, timeoutMs: plan.timeoutMs };
    lines.set(file, await attributeStage(stages, input, oracle));
  }
  return lines;
};

/**
 * Run a suite: the text to print and whether the run passed. All that can stop a run is checked
 * before the first case runs, in this order: the corpus has a case and not too many, every expected
 * file can be used (golden mode), the suite matches its manifest, the expected-failures list can be
 * read. Then the cases run, the list sorts them and the first failing cases get their stage line.
 * A command that cannot be started rejects with `DiffSpawnError`, as in `runDiff`.
 */
export const runSuite = async (
  plan: DiffPlan,
  corpus: string,
): Promise<{ text: string; ok: boolean }> => {
  const files = await suiteCases(plan, corpus);
  if (!files.ok) return { text: files.error, ok: false };
  const reference = await referenceOf(plan, files.value);
  if (!reference.ok) return { text: reference.error, ok: false };
  const changed = await manifestProblem(plan, files.value, reference.value);
  if (changed !== null) return { text: changed, ok: false };
  const listed = await listedFailures(plan.expectedFailures);
  if (!listed.ok) return { text: listed.error, ok: false };
  const cases = await runCases(plan, reference.value, files.value);
  const verdicts = classifyCases(cases, listed.value);
  return formatSuiteReport({
    verdicts,
    reference: reference.value.kind,
    ...(plan.expectedFailures !== undefined && {
      listPath: plan.expectedFailures,
    }),
    ...(plan.summary && { summary: summaryLines(cases, verdicts) }),
    ...(plan.stages !== undefined && {
      stageLines: await stageLinesOf(plan, plan.stages, verdicts.failures),
    }),
  });
};
