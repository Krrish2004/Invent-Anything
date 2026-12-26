import type { InventionSpend } from "./inventionSpend.js";

const lastJsonLine = (stdout: string): string =>
  stdout
    .trim()
    .split("\n")
    .findLast((line) => line.trimStart().startsWith("{")) ?? stdout;

const count = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;

/** The envelope object of claude's `--output-format json` output, or null when it is not one. */
export const parseClaudeEnvelope = (
  stdout: string,
): Record<string, unknown> | null => {
  try {
    const parsed: unknown = JSON.parse(lastJsonLine(stdout));
    return typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};

/**
 * The spend of one claude run out of its envelope: usd from `total_cost_usd`, one run, input
 * tokens summed over plain, cache-creation and cache-read input, output tokens. Missing fields
 * count as 0; null when the output is not an envelope.
 */
export const spendFromEnvelope = (stdout: string): InventionSpend | null => {
  const envelope = parseClaudeEnvelope(stdout);
  if (envelope === null) return null;
  const usage =
    typeof envelope.usage === "object" && envelope.usage !== null
      ? (envelope.usage as Record<string, unknown>)
      : {};
  return {
    usd:
      typeof envelope.total_cost_usd === "number" && envelope.total_cost_usd > 0
        ? envelope.total_cost_usd
        : 0,
    runs: 1,
    input_tokens:
      count(usage.input_tokens) +
      count(usage.cache_creation_input_tokens) +
      count(usage.cache_read_input_tokens),
    output_tokens: count(usage.output_tokens),
  };
};

const MAX_LINE = 400;

const cut = (text: string): string =>
  text.length <= MAX_LINE ? text : `${text.slice(0, MAX_LINE - 1)}…`;

const amountIn = (error: string | undefined): number | undefined => {
  const found = /\$(\d+(?:\.\d+)?)/u.exec(error ?? "");
  return found === null ? undefined : Number(found[1]);
};

/** Which preset ran, and the dollar cap passed to claude (`--max-budget-usd`), if any. */
export interface ErrorLineOptions {
  readonly kind: "planner" | "builder";
  readonly capUsd?: number;
}

/**
 * One line for an error envelope that carries no answer of its own (claude's envelope is several
 * kilobytes, too long for a reason or limitation): the per-run cap and the setting to raise when
 * claude stopped at `--max-budget-usd`, else claude's errors, at most 400 characters. Null when the
 * run reported no error or answered with a `result`.
 */
export const errorLineOf = (
  envelope: Readonly<Record<string, unknown>>,
  options: ErrorLineOptions,
): string | null => {
  if (envelope.is_error !== true) return null;
  if (typeof envelope.result === "string" && envelope.result !== "")
    return null;
  const errors = Array.isArray(envelope.errors)
    ? envelope.errors.filter((e): e is string => typeof e === "string")
    : [];
  if (envelope.subtype === "error_max_budget_usd") {
    const cap = options.capUsd ?? amountIn(errors[0]);
    const amount = cap === undefined ? "" : `$${cap.toFixed(2)} `;
    return `claude stopped at the ${amount}per-run cap before answering; raise ${options.kind}.max_run_usd to allow more.`;
  }
  const subtype =
    typeof envelope.subtype === "string" ? envelope.subtype : "unknown error";
  const detail = errors.length > 0 ? errors.join("; ") : subtype;
  return cut(`claude reported an error: ${detail}`);
};
