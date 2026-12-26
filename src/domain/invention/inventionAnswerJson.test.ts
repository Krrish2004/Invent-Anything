import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  answerJsonSchema,
  jsonInAnswer,
  parseAnswerJson,
} from "./inventionAnswerJson.js";

const FENCE = "```";

describe("jsonInAnswer", () => {
  it("reads plain JSON with white space around it", () => {
    expect(jsonInAnswer(' {"a":1}\n')).toEqual({ a: 1 });
    expect(jsonInAnswer("[1, 2]")).toEqual([1, 2]);
    expect(jsonInAnswer("null")).toBeNull();
  });

  it("reads the first fenced block, tagged json or not", () => {
    const tagged = `Here you go:\n${FENCE}json\n{"a":1}\n${FENCE}\nDone.`;
    expect(jsonInAnswer(tagged)).toEqual({ a: 1 });
    expect(jsonInAnswer(`${FENCE}\n{"a":2}\n${FENCE}`)).toEqual({ a: 2 });
    expect(jsonInAnswer(`${FENCE}JSON {"a":3}${FENCE}`)).toEqual({ a: 3 });
    const two = `${FENCE}json\n[1]\n${FENCE}\n${FENCE}json\n[2]\n${FENCE}`;
    expect(jsonInAnswer(two)).toEqual([1]);
  });

  it("reads JSON inside prose from the first brace to the last", () => {
    expect(jsonInAnswer('Answer: {"a":{"b":[1,2]}} thanks')).toEqual({
      a: { b: [1, 2] },
    });
  });

  it("falls back to the braces when the fenced block is not JSON", () => {
    const text = `${FENCE}ts\nconst x = 1;\n${FENCE}\nSo: {"a":4}`;
    expect(jsonInAnswer(text)).toEqual({ a: 4 });
    expect(jsonInAnswer(`${FENCE}json\n{"a":5}`)).toEqual({ a: 5 });
  });

  it("reads a later fenced block when the first one is not JSON", () => {
    const code = `${FENCE}c\nint main(void) { return 0; }\n${FENCE}`;
    const text = `${code}\nAnswer:\n${FENCE}json\n{"findings":[]}\n${FENCE}`;
    expect(jsonInAnswer(text)).toEqual({ findings: [] });
  });

  it("skips a brace in the prose before the answer", () => {
    const prose = 'I read `if (x) { return; }` first. {"findings":[]}';
    expect(jsonInAnswer(prose)).toEqual({ findings: [] });
    const nested = '{ return; } {"a":[{"b":1}]} ';
    expect(jsonInAnswer(nested)).toEqual({ a: [{ b: 1 }] });
  });

  it("tries 64 braces as the start of the answer, then gives up", () => {
    const after = (braces: number): unknown =>
      jsonInAnswer(`${"{ ".repeat(braces)}{"a":6}`);
    expect(after(63)).toEqual({ a: 6 });
    expect(after(64)).toBeUndefined();
  });

  it("gives undefined for text that holds no JSON", () => {
    const unfinished = `${FENCE}json\n{oops\n${FENCE}`;
    const texts = ["", "not json at all", "{ broken", "} {", "a {b} c"];
    for (const text of [...texts, unfinished])
      expect(jsonInAnswer(text), text).toBeUndefined();
  });
});

describe("answerJsonSchema", () => {
  const schema = z.strictObject({
    name: z.string().max(8).describe("A name."),
    size: z.int().min(1).exactOptional(),
  });

  it("gives the bare JSON Schema, without the $schema key", () => {
    const json = answerJsonSchema(schema);
    expect(Object.keys(json)).not.toContain("$schema");
    expect(json).toMatchObject({
      type: "object",
      properties: {
        name: { type: "string", maxLength: 8, description: "A name." },
        size: { type: "integer", minimum: 1 },
      },
      required: ["name"],
      additionalProperties: false,
    });
  });

  it("is plain JSON", () => {
    const json = answerJsonSchema(schema);
    expect(JSON.parse(JSON.stringify(json))).toEqual(json);
    expect(Object.getOwnPropertyNames(json)).not.toContain("~standard");
  });
});

describe("parseAnswerJson", () => {
  const schema = z.strictObject({
    items: z.array(z.strictObject({ id: z.int().min(1) })).max(2),
  });

  it("parses an answer that is plain, fenced or inside prose", () => {
    const value = { items: [{ id: 1 }] };
    const json = JSON.stringify(value);
    const fenced = `${FENCE}json\n${json}\n${FENCE}`;
    for (const text of [json, fenced, `Here is my answer: ${json}`])
      expect(parseAnswerJson(schema, text)).toEqual({ ok: true, value });
  });

  it("refuses text without JSON and JSON that is not an object", () => {
    expect(parseAnswerJson(schema, "I found nothing.")).toEqual({
      ok: false,
      error: "The answer is not valid JSON.",
    });
    for (const text of ["[]", "null", "3", '"items"'])
      expect(parseAnswerJson(schema, text), text).toEqual({
        ok: false,
        error: "The answer must be a JSON object.",
      });
  });

  it("names the path of the first schema issue", () => {
    const deep = parseAnswerJson(schema, '{"items":[{"id":1},{"id":0}]}');
    expect(!deep.ok && deep.error).toMatch(/^items\.1\.id: \S/u);
    const missing = parseAnswerJson(schema, "{}");
    expect(!missing.ok && missing.error).toMatch(/^items: \S/u);
  });

  it("gives the message alone when the issue has no path", () => {
    const parsed = parseAnswerJson(schema, '{"items":[],"more":1}');
    const error = parsed.ok ? "" : parsed.error;
    expect(error).toMatch(/^[A-Za-z]/u);
    expect(error).toContain("more");
  });

  it("keeps the error on one line of at most 300 characters", () => {
    const key = `long\n${"k".repeat(400)}`;
    const answer = JSON.stringify({ items: [], [key]: 1 });
    const parsed = parseAnswerJson(schema, answer);
    const error = parsed.ok ? "" : parsed.error;
    expect(error).toContain("long kkk");
    expect(error).not.toContain("\n");
    expect(error).toHaveLength(300);
  });
});
