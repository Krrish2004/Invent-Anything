import { describe, expect, it } from "vitest";

import { runFaultSchema } from "./inventionRunFault.js";
import { envelopeFault, retryAtIn } from "./inventionRunFaultEnvelope.js";

/** 27 November 2026, 10:00 on this machine's clock; every clock case uses the same constructor. */
const NOW = new Date(2026, 10, 27, 10, 0);
/** 11:00 UTC on 27 November 2025, in epoch seconds. */
const EPOCH_SECONDS = 1_764_241_200;
const EPOCH_ISO = "2025-11-27T11:00:00.000Z";

/** Example texts for the limit rows of the table, each matching one row alone. */
const LIMIT_TEXTS = [
  "Claude AI usage limit for this week is used up",
  "This request would exceed the rate limit of your organization",
  '{"type":"error","error":{"type":"rate_limit_error"}}',
  "RateLimitError",
  "Your rate-limit was exceeded",
  "5-hour limit reached",
  "You've hit your limit",
  "You exceeded your current quota",
  "quota_exceeded",
  "Too Many Requests",
  "API Error: 429 (no body)",
];

/** Example texts for the error rows of the table, each matching one row alone. */
const ERROR_TEXTS = [
  "Overloaded",
  "API Error: 500 (no body)",
  "API Error: 502 Bad Gateway",
  "API Error (503)",
  "API Error: 504 Gateway Timeout",
  'API Error: 529 {"type":"error"}',
  "Internal server error",
  "Connection error.",
  "TypeError: fetch failed",
  "read ECONNRESET",
  "connect ETIMEDOUT 160.79.104.10:443",
  "socket hang up",
  "OAuth authentication is currently not supported.",
  "Invalid API key",
  "Please run /login",
  "OAuth token has expired",
  "Credit balance is too low",
];

/** Texts that look near a row and are the run's own trouble. */
const OWN_TEXTS = [
  "fake planner refusal",
  "fake builder failure",
  "Context limit reached",
  "Output token limit reached",
  "turn limit reached",
  "budget limit reached",
  "a separate limit applies to this field",
  "unexpected quotation mark at line 3",
  "API Error: 400 invalid_request_error",
  "API Error: 4290",
  "API Error: 5000",
  "error 529 in the test suite",
  "",
];

/** An error envelope as claude prints it for a provider failure: `subtype` success, `is_error` true. */
const failed = (fields: Record<string, unknown>): Record<string, unknown> => ({
  type: "result",
  subtype: "success",
  is_error: true,
  total_cost_usd: 0,
  ...fields,
});

/** An error envelope with its text in `errors`, as claude prints an error that has no result. */
const failedWith = (text: string): Record<string, unknown> =>
  failed({ subtype: "error_during_execution", errors: [text] });

/** The ISO form of a local time, built as `retryAtIn` builds it. */
const at = (...parts: [number, number, number, number, number]): string =>
  new Date(...parts).toISOString();

describe("envelopeFault", () => {
  it.each(LIMIT_TEXTS)("reads %j as a provider limit", (text) => {
    const fault = { class: "provider_limit", detail: text };
    expect(envelopeFault(failed({ result: text }), NOW)).toStrictEqual(fault);
    expect(envelopeFault(failedWith(text), NOW)).toStrictEqual(fault);
    const shouted = failed({ result: text.toUpperCase() });
    expect(envelopeFault(shouted, NOW)?.class).toBe("provider_limit");
  });

  it.each(ERROR_TEXTS)("reads %j as a provider error", (text) => {
    const fault = { class: "provider_error", detail: text };
    expect(envelopeFault(failed({ result: text }), NOW)).toStrictEqual(fault);
    expect(envelopeFault(failedWith(text), NOW)).toStrictEqual(fault);
    const lowered = failed({ result: text.toLowerCase() });
    expect(envelopeFault(lowered, NOW)?.class).toBe("provider_error");
  });

  it.each(OWN_TEXTS)("leaves %j a failed attempt", (text) => {
    const own = failed({ subtype: "error_during_execution", result: text });
    expect(envelopeFault(own, NOW)).toBeUndefined();
    expect(envelopeFault(failedWith(text), NOW)).toBeUndefined();
  });

  it("is never a fault when claude stopped the run at its budget or turn cap", () => {
    for (const subtype of ["error_max_budget_usd", "error_max_turns"]) {
      const capped = failed({
        subtype,
        result: "usage limit reached",
        errors: ["Reached maximum budget ($1)", "Overloaded"],
      });
      expect(envelopeFault(capped, NOW), subtype).toBeUndefined();
    }
  });

  it("is never a fault unless is_error is true", () => {
    const text = { result: "Claude AI usage limit reached" };
    expect(envelopeFault({ ...text, is_error: false }, NOW)).toBeUndefined();
    expect(envelopeFault({ ...text, is_error: "true" }, NOW)).toBeUndefined();
    expect(envelopeFault(text, NOW)).toBeUndefined();
    expect(envelopeFault({}, NOW)).toBeUndefined();
  });

  it("reads result and the strings of errors together, a limit before an error", () => {
    const both = failed({
      result: "Overloaded",
      errors: ["rate limit exceeded", 7, null, "socket hang up"],
    });
    expect(envelopeFault(both, NOW)).toStrictEqual({
      class: "provider_limit",
      detail: "Overloaded; rate limit exceeded; socket hang up",
    });
    const noText = failed({ result: 7, errors: "Overloaded" });
    expect(envelopeFault(noText, NOW)).toBeUndefined();
  });

  it("cuts the detail to 400 characters", () => {
    const long = failed({ result: `Overloaded ${"x".repeat(1000)}` });
    const fault = envelopeFault(long, NOW);
    expect(fault?.detail).toHaveLength(400);
    expect(fault?.detail?.endsWith("…")).toBe(true);
    expect(runFaultSchema.safeParse(fault).success).toBe(true);
  });

  it("gives a limit the retry time its text names", () => {
    const text = `Claude AI usage limit reached|${EPOCH_SECONDS}`;
    const fault = envelopeFault(failed({ result: text }), NOW);
    expect(fault).toStrictEqual({
      class: "provider_limit",
      retry_at: EPOCH_ISO,
      detail: text,
    });
    expect(runFaultSchema.safeParse(fault).success).toBe(true);
    const clock = failed({ result: "5-hour limit reached ∙ resets 3pm" });
    expect(envelopeFault(clock, NOW)?.retry_at).toBe(at(2026, 10, 27, 15, 0));
  });

  it("gives a provider error no retry time", () => {
    const text = "Overloaded, try again in 5 minutes";
    expect(envelopeFault(failed({ result: text }), NOW)).toStrictEqual({
      class: "provider_error",
      detail: text,
    });
  });
});

describe("retryAtIn", () => {
  it("reads ten digits after a pipe as epoch seconds", () => {
    const text = `usage limit reached|${EPOCH_SECONDS}`;
    expect(retryAtIn(text, NOW)).toBe(EPOCH_ISO);
    expect(retryAtIn(`${text}|more`, NOW)).toBe(EPOCH_ISO);
    expect(retryAtIn(`${text}000`, NOW)).toBeUndefined();
    expect(retryAtIn("limit|12345", NOW)).toBeUndefined();
    expect(retryAtIn(`limit ${EPOCH_SECONDS}`, NOW)).toBeUndefined();
  });

  it("adds the seconds, minutes or hours of a relative form to now", () => {
    const after = (ms: number): string =>
      new Date(NOW.getTime() + ms).toISOString();
    expect(retryAtIn("retry after 30 seconds", NOW)).toBe(after(30_000));
    expect(retryAtIn("Please try again in 5 minutes.", NOW)).toBe(
      after(300_000),
    );
    expect(retryAtIn("Try again in 2 hours", NOW)).toBe(after(7_200_000));
    expect(retryAtIn("Retry after 1 Hour", NOW)).toBe(after(3_600_000));
    expect(retryAtIn("try again in a minute", NOW)).toBeUndefined();
    expect(retryAtIn("try again in 3 days", NOW)).toBeUndefined();
  });

  it("reads a resets time as the next such local time today", () => {
    expect(retryAtIn("resets 3pm", NOW)).toBe(at(2026, 10, 27, 15, 0));
    expect(retryAtIn("resets 11:30pm", NOW)).toBe(at(2026, 10, 27, 23, 30));
    expect(retryAtIn("resets at 3pm", NOW)).toBe(at(2026, 10, 27, 15, 0));
    expect(retryAtIn("Resets at 10:05 AM", NOW)).toBe(at(2026, 10, 27, 10, 5));
    expect(retryAtIn("resets 12pm", NOW)).toBe(at(2026, 10, 27, 12, 0));
    expect(retryAtIn("limit will reset at 3pm", NOW)).toBe(
      at(2026, 10, 27, 15, 0),
    );
  });

  it("moves a resets time that is not after now to the next day", () => {
    expect(retryAtIn("resets 9am", NOW)).toBe(at(2026, 10, 28, 9, 0));
    expect(retryAtIn("resets 10am", NOW)).toBe(at(2026, 10, 28, 10, 0));
    expect(retryAtIn("resets 12am", NOW)).toBe(at(2026, 10, 28, 0, 0));
    const monthEnd = new Date(2026, 10, 30, 23, 0);
    expect(retryAtIn("resets 9am", monthEnd)).toBe(at(2026, 11, 1, 9, 0));
  });

  it("is undefined when the text names no time it can read", () => {
    const unread = [
      "",
      "usage limit reached",
      "resets soon",
      "resets 13pm",
      "resets 0am",
      "resets 3:75pm",
      "resets 15:00",
      "resets Nov 28 at 3pm",
    ];
    for (const text of unread)
      expect(retryAtIn(text, NOW), text).toBeUndefined();
    expect(retryAtIn("retry after 30 seconds", new Date(NaN))).toBeUndefined();
  });

  it("prefers the epoch time, then the relative form, then the clock time", () => {
    const all = `resets 3pm, try again in 5 minutes|${EPOCH_SECONDS}`;
    expect(retryAtIn(all, NOW)).toBe(EPOCH_ISO);
    expect(retryAtIn("resets 3pm, try again in 5 minutes", NOW)).toBe(
      new Date(NOW.getTime() + 300_000).toISOString(),
    );
  });
});
