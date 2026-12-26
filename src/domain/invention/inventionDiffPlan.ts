import { z } from "zod";
import { err, ok, type Result } from "../result.js";
import { goldenSuffix } from "./inventionDiffGolden.js";
import { parseStages, type StageSpec } from "./inventionDiffStages.js";

/** Pure parts of the options of `invention-diff`: the option texts of the command line, checked into the one plan a run follows. */

/** The rule of an argv option: 1 to 32 words of 1 to 4096 characters. */
const argvSchema = z.array(z.string().min(1).max(4096)).min(1).max(32);

/**
 * The options of `invention-diff` as the command line gives them, each still a text. An option
 * that is not given is absent or undefined, so the options object of the command fits as it is.
 * The corpus is not among them: a run takes it beside its plan.
 */
export interface DiffOptionFields {
  readonly subject: string;
  readonly oracle?: string | undefined;
  readonly expectedExt?: string | undefined;
  readonly stdin: boolean;
  readonly timeoutMs: number;
  readonly expectedFailures?: string | undefined;
  readonly manifest?: string | undefined;
  readonly summary: boolean;
  readonly stages?: string | undefined;
}

/**
 * The checked options of one run. Exactly one of `oracle` and `expectedExt` is set. An option
 * that was not given has no key here; none is ever set to undefined.
 */
export interface DiffPlan {
  readonly subject: readonly string[];
  readonly oracle?: readonly string[];
  /** The suffix of the expected files (golden mode). */
  readonly expectedExt?: string;
  readonly stdin: boolean;
  readonly timeoutMs: number;
  /** The path of the expected-failures list, with no leading `./`. */
  readonly expectedFailures?: string;
  /** The path of the manifest, with no leading `./`. */
  readonly manifest?: string;
  readonly summary: boolean;
  readonly stages?: readonly StageSpec[];
}

/**
 * A checked `--subject` or `--oracle` value: a JSON array of 1 to 32 argv strings of 1 to 4096
 * characters. `name` is the name of the option without its dashes; the error is a whole sentence.
 */
export const parseDiffArgv = (
  name: string,
  text: string,
): Result<readonly string[], string> => {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return err(`--${name} must be a JSON array of strings`);
  }
  const parsed = argvSchema.safeParse(value);
  if (!parsed.success)
    return err(
      `--${name} must be a JSON array of 1 to 32 strings of 1 to 4096 characters`,
    );
  return ok(parsed.data);
};

/** What the subject is compared with: the argv of an oracle, or the suffix of the expected files. */
type Reference =
  | { readonly oracle: readonly string[] }
  | { readonly expectedExt: string };

const referenceOf = (fields: DiffOptionFields): Result<Reference, string> => {
  const { oracle, expectedExt } = fields;
  if (oracle !== undefined && expectedExt === undefined) {
    const argv = parseDiffArgv("oracle", oracle);
    return argv.ok ? ok({ oracle: argv.value }) : argv;
  }
  if (oracle === undefined && expectedExt !== undefined) {
    const suffix = goldenSuffix(expectedExt);
    return suffix.ok ? ok({ expectedExt: suffix.value }) : suffix;
  }
  return err("give exactly one of --oracle and --expected-ext");
};

const stagesOf = (
  text: string | undefined,
): Result<readonly StageSpec[] | undefined, string> => {
  if (text === undefined) return ok(undefined);
  const stages = parseStages(text);
  return stages.ok ? stages : err(`--stages ${stages.error}`);
};

/**
 * A path with no leading `./`, as a glob gives it, so that `./suite/known.txt` and
 * `suite/known.txt` are one file. The slashes after the dot all go, so `.//a` stays relative.
 */
const plainPath = (path: string): string => path.replace(/^(?:\.\/+)+/u, "");

/** The path an option names; undefined when the option is not given. A text that is `./` alone names no file. */
const pathOf = (
  name: string,
  text: string | undefined,
): Result<string | undefined, string> => {
  if (text === undefined) return ok(undefined);
  const path = plainPath(text);
  return path === "" ? err(`--${name} must name a file`) : ok(path);
};

/**
 * The plan of a run, or the first thing wrong with its options as a sentence to print. Checked in
 * this order: the subject argv; that exactly one of `oracle` and `expectedExt` is given; the
 * oracle argv or the suffix; the stages; the paths of the expected-failures list and of the
 * manifest, which lose a leading `./`. The time limit and the two switches are passed on.
 */
export const diffPlanOf = (
  fields: DiffOptionFields,
): Result<DiffPlan, string> => {
  const subject = parseDiffArgv("subject", fields.subject);
  if (!subject.ok) return subject;
  const reference = referenceOf(fields);
  if (!reference.ok) return reference;
  const stages = stagesOf(fields.stages);
  if (!stages.ok) return stages;
  const list = pathOf("expected-failures", fields.expectedFailures);
  if (!list.ok) return list;
  const manifest = pathOf("manifest", fields.manifest);
  if (!manifest.ok) return manifest;
  return ok({
    subject: subject.value,
    ...reference.value,
    stdin: fields.stdin,
    timeoutMs: fields.timeoutMs,
    ...(list.value !== undefined && { expectedFailures: list.value }),
    ...(manifest.value !== undefined && { manifest: manifest.value }),
    summary: fields.summary,
    ...(stages.value !== undefined && { stages: stages.value }),
  });
};

/**
 * True for a run that uses nothing newer than v17: an oracle, and no expected-failures list, no
 * manifest, no stages and no summary. The command then takes its unchanged v17 path. It is a type
 * guard, so the plan can be given to that path as it is, with its oracle known to be set.
 */
export const isPlainDiff = (
  plan: DiffPlan,
): plan is DiffPlan & { readonly oracle: readonly string[] } =>
  plan.oracle !== undefined &&
  plan.expectedFailures === undefined &&
  plan.manifest === undefined &&
  plan.stages === undefined &&
  !plan.summary;
