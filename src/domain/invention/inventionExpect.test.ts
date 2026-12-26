import { describe, expect, it } from "vitest";

import { createExpectation } from "./inventionExpect.js";

const compile = (pattern: string) => {
  const result = createExpectation(pattern);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe("createExpectation", () => {
  it("matches a pattern split across chunks", () => {
    const expectation = compile("kernel booted");
    expect(expectation.feed("starting ker")).toBe(false);
    expect(expectation.feed("nel boo")).toBe(false);
    expect(expectation.feed("ted\n")).toBe(true);
    expect(expectation.matched).toBe(true);
    expect(expectation.feed("more")).toBe(true);
  });

  it("does not match unrelated output and keeps the tail", () => {
    const expectation = compile("^listening$");
    expect(expectation.feed("not listening yet\n")).toBe(false);
    expect(expectation.matched).toBe(false);
    expect(expectation.tail()).toBe("not listening yet\n");
  });

  it("anchors per line", () => {
    const expectation = compile("^listening$");
    expect(expectation.feed("boot\nlistening\n")).toBe(true);
  });

  it("reports an invalid pattern as an error value", () => {
    const result = createExpectation("(unclosed");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("Invalid pattern");
  });

  it("stays bounded on a large stream and still matches a late marker", () => {
    const expectation = compile("DONE");
    const chunk = "x".repeat(10_000);
    for (let i = 0; i < 300; i += 1) expectation.feed(chunk);
    expect(expectation.tail()).toHaveLength(4000);
    expect(expectation.matched).toBe(false);
    expectation.feed("DO");
    expect(expectation.feed("NE")).toBe(true);
    expect(expectation.tail().endsWith("DONE")).toBe(true);
  });

  it("forgets text older than the window", () => {
    const expectation = compile("EARLY.*LATE");
    expectation.feed("EARLY");
    expectation.feed("x".repeat(70_000));
    expect(expectation.feed("LATE")).toBe(false);
  });
});
