import { err, ok, type Result } from "../result.js";

/** The most values of one axis, the most variants of one sweep, the output lines the report shows of a failing variant, and the characters of a refused word that an error quotes. */
const MAX_VALUES = 8;
const MAX_VARIANTS = 16;
const REPORT_LINES = 12;
const QUOTE_CUT = 80;
const GAPS = /\s+/u;
const WHOLE = /^\d{1,9}$/u;
const MEMORY = /^[1-9]\d{0,5}[MG]$/u;
const APPEND = /^--?append$/u;
const ICOUNT_OFF = "off";
const HASH_HINT = "; a # may only start a comment line";

type SweepAxisName = "smp" | "mem" | "icount" | "seed";
type Choice = readonly [SweepAxisName, string];

/** One axis of a sweep: its values in file order, each as it is passed on. */
interface SweepAxis {
  readonly axis: SweepAxisName;
  readonly values: readonly string[];
}

/** One boot of a sweep: its name in the report and the QEMU arguments it adds, one word each. */
interface SweepVariant {
  readonly label: string;
  readonly args: readonly string[];
}

interface AxisRule {
  /** What a value of the axis is, for a refusal. */
  readonly takes: string;
  /** The value as it is passed on, or undefined when the word is refused. */
  readonly read: (word: string) => string | undefined;
  /** The QEMU arguments of one value. */
  readonly args: (value: string) => string[];
}

/** A reader of whole numbers from `least` to `most`; the value is passed on without leading zeros. */
const wholeIn =
  (least: number, most: number) =>
  (word: string): string | undefined => {
    if (!WHOLE.test(word)) return undefined;
    const value = Number(word);
    return value >= least && value <= most ? String(value) : undefined;
  };

const shift = wholeIn(0, 10);

const RULES: Readonly<Record<SweepAxisName, AxisRule>> = {
  smp: {
    takes: "CPU counts from 1 to 64",
    read: wholeIn(1, 64),
    args: (value) => ["-smp", value],
  },
  mem: {
    takes: "memory sizes, digits and then M or G (such as 256M)",
    read: (word) => (MEMORY.test(word) ? word : undefined),
    args: (value) => ["-m", value],
  },
  icount: {
    takes: "instruction counter shifts from 0 to 10, or off",
    read: (word) => (word === ICOUNT_OFF ? word : shift(word)),
    args: (value) =>
      value === ICOUNT_OFF ? [] : ["-icount", `shift=${value}`],
  },
  seed: {
    takes: "seeds from 0 to 999999999",
    read: wholeIn(0, 999_999_999),
    args: (value) => ["-append", `seed=${value}`],
  },
};

const AXES = Object.keys(RULES).join(", ");

const isAxisName = (word: string): word is SweepAxisName =>
  Object.hasOwn(RULES, word);

const quoted = (text: string): string =>
  JSON.stringify(text.slice(0, QUOTE_CUT));

/** One trimmed line that is neither blank nor a comment, as an axis; an error is the reason alone. */
const readAxis = (content: string): Result<SweepAxis, string> => {
  const [axis = "", ...words] = content.split(GAPS);
  if (!isAxisName(axis))
    return err(`unknown axis ${quoted(axis)}: write one of ${AXES}`);
  if (words.length === 0 || words.length > MAX_VALUES)
    return err(
      `${axis} takes 1 to ${MAX_VALUES} values but the line has ${words.length}`,
    );
  const rule = RULES[axis];
  const values: string[] = [];
  for (const word of words) {
    const value = rule.read(word);
    if (value === undefined)
      return err(
        `${axis} takes ${rule.takes}, not ${quoted(word)}${word.includes("#") ? HASH_HINT : ""}`,
      );
    if (values.includes(value))
      return err(`${axis} lists the value ${value} twice`);
    values.push(value);
  }
  return ok({ axis, values });
};

/**
 * Parse a sweep file (`tests/boot_<name>.sweep`): the variants one boot test runs in. One axis per
 * line, each at most once, with 1 to 8 values; blank lines and lines starting with `#` are skipped:
 *
 *     smp <n> ...          CPU counts, 1 to 64
 *     mem <size> ...       memory sizes: digits, then M or G
 *     icount <shift> ...   instruction counter shifts, 0 to 10, or off for a run without it
 *     seed <n> ...         seeds, 0 to 999999999, given to the kernel as `seed=<n>`
 *
 * Every combination runs, so the variants are the product of the value counts: more than 16 are
 * refused, with the count, and so is a file with no axis. `file` is the name the file is reported
 * under: an error reads `file:line: message` and names the first bad line.
 */
export const parseBootSweep = (
  text: string,
  file: string,
): Result<SweepAxis[], string> => {
  const axes: SweepAxis[] = [];
  const lines = new Map<SweepAxisName, number>();
  for (const [index, raw] of text.split("\n").entries()) {
    const content = raw.trim();
    if (content === "" || content.startsWith("#")) continue;
    const line = index + 1;
    const read = readAxis(content);
    if (!read.ok) return err(`${file}:${line}: ${read.error}`);
    const { axis } = read.value;
    const first = lines.get(axis);
    if (first !== undefined)
      return err(
        `${file}:${line}: ${axis} is given twice (first on line ${first})`,
      );
    lines.set(axis, line);
    axes.push(read.value);
  }
  if (axes.length === 0)
    return err(`${file}: no axis found: write at least one of ${AXES}`);
  const total = axes.reduce((count, { values }) => count * values.length, 1);
  if (total > MAX_VARIANTS)
    return err(
      `${file}: the sweep has ${total} variants and at most ${MAX_VARIANTS} are run: list fewer values`,
    );
  return ok(axes);
};

/**
 * The variants of a sweep: every combination of one value per axis, the first axis of the file
 * changing slowest. A label reads `smp=2 seed=1`. The arguments are words as a `.qemu` file takes
 * them: `-smp <n>`, `-m <size>`, `-icount shift=<n>` (nothing for `off`) and `-append seed=<n>`.
 * No axis gives no variant.
 */
export const sweepVariants = (axes: readonly SweepAxis[]): SweepVariant[] => {
  if (axes.length === 0) return [];
  const rows = axes.reduce<Choice[][]>(
    (soFar, { axis, values }) =>
      soFar.flatMap((row) =>
        values.map((value): Choice[] => [...row, [axis, value]]),
      ),
    [[]],
  );
  return rows.map((row) => ({
    label: row.map(([axis, value]) => `${axis}=${value}`).join(" "),
    args: row.flatMap(([axis, value]) => RULES[axis].args(value)),
  }));
};

/** Why a sweep cannot run over the arguments of the test's `.qemu` file, or undefined when it can: a seed reaches the kernel through `-append`, QEMU keeps only the last one, and the test's own would be lost without a word. */
export const sweepConflict = (
  axes: readonly SweepAxis[],
  bootArgs: readonly string[],
): string | undefined =>
  axes.some(({ axis }) => axis === "seed") &&
  bootArgs.some((word) => APPEND.test(word))
    ? "the sweep has a seed axis, which reaches the kernel through -append, and the .qemu file has an -append of its own: QEMU keeps only the last one, so remove one of the two"
    : undefined;

const counted = (count: number): string =>
  `${count} variant${count === 1 ? "" : "s"}`;

/** The end of a variant's output: its last 12 lines, or nothing when it printed nothing. */
const lastLines = (text: string): string[] =>
  text.trim() === "" ? [] : text.trimEnd().split("\n").slice(-REPORT_LINES);

/**
 * The report of a sweep, one entry per line to print: `sweep ok: <n> variants` when every variant
 * passed; else, per failing variant, `sweep failed: <label>` and the last 12 lines of its output,
 * then `sweep failed: <k> of <n> variants: <labels>`. A sweep in which no variant ran has not passed.
 */
export const sweepReport = (
  results: readonly {
    readonly label: string;
    readonly ok: boolean;
    readonly text: string;
  }[],
): { readonly passed: boolean; readonly lines: string[] } => {
  if (results.length === 0)
    return { passed: false, lines: ["sweep failed: no variant ran"] };
  const failed = results.filter((result) => !result.ok);
  if (failed.length === 0)
    return { passed: true, lines: [`sweep ok: ${counted(results.length)}`] };
  const labels = failed.map(({ label }) => label).join(", ");
  return {
    passed: false,
    lines: [
      ...failed.flatMap(({ label, text }) => [
        `sweep failed: ${label}`,
        ...lastLines(text),
      ]),
      `sweep failed: ${failed.length} of ${counted(results.length)}: ${labels}`,
    ],
  };
};
