import { detailOf, type RunFault } from "./inventionRunFault.js";

const MS_PER_SECOND = 1000;

/** claude's own stops (`--max-budget-usd`, `--max-turns`): that run was the node's, whatever its text says. */
const OWN_SUBTYPES: ReadonlySet<string> = new Set([
  "error_max_budget_usd",
  "error_max_turns",
]);

/**
 * What the text of an error envelope says of the provider; the first row that matches wins.
 * Written from knowledge of claude's and the API's messages, not checked against an installed
 * claude. A limit of the run itself ("context limit reached") is not the provider's, "separate
 * limit" is no rate limit and "quotation" is no quota.
 */
const FAULT_TABLE: readonly {
  readonly class: "provider_limit" | "provider_error";
  readonly pattern: RegExp;
}[] = [
  { class: "provider_limit", pattern: /usage limit/iu },
  { class: "provider_limit", pattern: /(?<![a-z])rate[ _-]?limit/iu },
  {
    class: "provider_limit",
    pattern: /(?<!\b(?:context|tokens?|turns?|budget) )limit reached/iu,
  },
  { class: "provider_limit", pattern: /hit your limit/iu },
  { class: "provider_limit", pattern: /(?<![a-z])quota(?![a-z])/iu },
  { class: "provider_limit", pattern: /too many requests/iu },
  { class: "provider_limit", pattern: /api error\D{0,16}429(?!\d)/iu },
  { class: "provider_error", pattern: /overloaded/iu },
  {
    class: "provider_error",
    pattern: /api error\D{0,16}(?:500|502|503|504|529)(?!\d)/iu,
  },
  { class: "provider_error", pattern: /internal server error/iu },
  { class: "provider_error", pattern: /connection error/iu },
  { class: "provider_error", pattern: /fetch failed/iu },
  { class: "provider_error", pattern: /econnreset/iu },
  { class: "provider_error", pattern: /etimedout/iu },
  { class: "provider_error", pattern: /socket hang up/iu },
  { class: "provider_error", pattern: /authentication/iu },
  { class: "provider_error", pattern: /invalid api key/iu },
  { class: "provider_error", pattern: /please run \/login/iu },
  { class: "provider_error", pattern: /oauth token/iu },
  { class: "provider_error", pattern: /credit balance/iu },
];

/** `|` and ten digits: a time in epoch seconds, as in "usage limit reached|1764241200". */
const EPOCH = /\|(\d{10})(?!\d)/u;
/** "retry after 30 seconds", "try again in 5 minutes", "try again in 2 hours". */
const RELATIVE =
  /\b(?:retry after|try again in)\s+(\d{1,6})\s*(second|minute|hour)s?\b/iu;
/** "resets 9am", "resets 3:30pm", "resets at 3pm": a clock time in this machine's time zone. */
const CLOCK = /\bresets?(?:\s+at)?\s+(\d{1,2})(?::(\d{2}))?\s*([ap])m\b/iu;

const UNIT_MS = new Map<string, number>([
  ["second", MS_PER_SECOND],
  ["minute", 60 * MS_PER_SECOND],
  ["hour", 3600 * MS_PER_SECOND],
]);

const epochIn = (text: string): Date | undefined => {
  const seconds = EPOCH.exec(text)?.[1];
  return seconds === undefined
    ? undefined
    : new Date(Number(seconds) * MS_PER_SECOND);
};

const relativeIn = (text: string, now: Date): Date | undefined => {
  const found = RELATIVE.exec(text);
  const unit = UNIT_MS.get(found?.[2]?.toLowerCase() ?? "");
  const count = found?.[1];
  return unit === undefined || count === undefined
    ? undefined
    : new Date(now.getTime() + Number(count) * unit);
};

/** The next local `hour:minute` after `now`: today's, or tomorrow's when today's is not after `now`. */
const clockIn = (text: string, now: Date): Date | undefined => {
  const found = CLOCK.exec(text);
  if (found === null) return undefined;
  const [, hourText = "", minuteText = "0", half = ""] = found;
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (hour < 1 || hour > 12 || minute > 59) return undefined;
  const hour24 = (hour % 12) + (half.toLowerCase() === "p" ? 12 : 0);
  const on = (day: number): Date =>
    new Date(now.getFullYear(), now.getMonth(), day, hour24, minute);
  const today = on(now.getDate());
  return today.getTime() > now.getTime() ? today : on(now.getDate() + 1);
};

/**
 * When a provider's limit text says the run can be repeated, as an ISO time: an epoch time after a
 * pipe, "retry after" or "try again in" some seconds, minutes or hours from `now`, or the next
 * local clock time a "resets" names. Undefined when the text names no time.
 */
export const retryAtIn = (text: string, now: Date): string | undefined => {
  const at = epochIn(text) ?? relativeIn(text, now) ?? clockIn(text, now);
  return at === undefined || Number.isNaN(at.getTime())
    ? undefined
    : at.toISOString();
};

/** The text an error envelope carries: its `result` and the strings of its `errors`, joined. */
const textOf = (envelope: Readonly<Record<string, unknown>>): string => {
  const { result, errors } = envelope;
  const head = typeof result === "string" ? [result] : [];
  const lines = Array.isArray(errors)
    ? errors.filter((line): line is string => typeof line === "string")
    : [];
  return [...head, ...lines].join("; ").trim();
};

/**
 * The run fault of claude's result envelope, or undefined when the run was the node's own: it
 * reported no error, claude stopped it at its budget or turn cap, or its text matches no row of
 * the table (such an error stays a failed attempt). A limit carries the retry time its text names.
 */
export const envelopeFault = (
  envelope: Readonly<Record<string, unknown>>,
  now: Date,
): RunFault | undefined => {
  const { is_error: isError, subtype } = envelope;
  if (isError !== true) return undefined;
  if (typeof subtype === "string" && OWN_SUBTYPES.has(subtype))
    return undefined;
  const text = textOf(envelope);
  const row = FAULT_TABLE.find(({ pattern }) => pattern.test(text));
  if (row === undefined) return undefined;
  const retryAt =
    row.class === "provider_limit" ? retryAtIn(text, now) : undefined;
  return {
    class: row.class,
    ...(retryAt !== undefined && { retry_at: retryAt }),
    detail: detailOf(text),
  };
};
