import { z } from "zod";
import { err, ok, type Result } from "../result.js";
import { safeParseJson } from "../safeJson.js";

const FENCE = "```";
/** Most `{` tried as the start of an answer; it bounds the work on a text full of braces. */
const MAX_STARTS = 64;
/** Most characters of a refusal line; a key a model made up can be long. */
const MAX_ERROR = 300;

const parsedJson = (text: string): unknown => {
  const parsed = safeParseJson(text.trim());
  return parsed.ok ? parsed.value : undefined;
};

/** The bodies of the closed fenced blocks, in order, each without its `json` tag. */
const fencedBodies = (text: string): string[] =>
  text
    .split(FENCE)
    .slice(0, -1)
    .filter((_, index) => index % 2 === 1)
    .map((body) => (/^json/iu.test(body) ? body.slice(4) : body));

/**
 * The JSON value that ends at the last `}`. It starts at the first `{` from which the text parses,
 * so a brace in the prose or the code before an answer does not hide the answer.
 */
const bracedJson = (text: string): unknown => {
  const close = text.lastIndexOf("}");
  let open = text.indexOf("{");
  let tries = 0;
  while (open >= 0 && open < close && tries < MAX_STARTS) {
    const value = parsedJson(text.slice(open, close + 1));
    if (value !== undefined) return value;
    open = text.indexOf("{", open + 1);
    tries += 1;
  }
  return undefined;
};

/**
 * The JSON value in an agent's output: the whole trimmed text, else the first fenced block that
 * parses (three backticks, optionally tagged json), else the text from a `{` to the last `}`,
 * starting at the first `{` that parses (64 are tried); undefined when none of them parses.
 */
export const jsonInAnswer = (text: string): unknown => {
  const whole = parsedJson(text);
  if (whole !== undefined) return whole;
  for (const body of fencedBodies(text)) {
    const inFence = parsedJson(body);
    if (inFence !== undefined) return inFence;
  }
  return bracedJson(text);
};

/**
 * The JSON Schema of an answer as claude's `--json-schema` option takes it: the schema's input
 * form without the top-level `$schema` key. IA validates the answer with the Zod schema itself.
 */
export const answerJsonSchema = (
  schema: z.ZodType,
): Record<string, unknown> => {
  const full = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  return Object.fromEntries(
    Object.entries(full).filter(([key]) => key !== "$schema"),
  );
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** One issue as `<path joined by dots>: <message>`, kept to one short line. */
const issueLine = (issue: z.core.$ZodIssue | undefined): string => {
  if (issue === undefined) return "The answer does not match its schema.";
  const path = issue.path.map(String).join(".");
  const line = path === "" ? issue.message : `${path}: ${issue.message}`;
  return line.replace(/\s+/gu, " ").slice(0, MAX_ERROR);
};

/**
 * Parse an agent's answer with its schema. The error is one short line: the text holds no JSON,
 * the JSON is not an object, or the first schema issue with its path.
 */
export const parseAnswerJson = <Schema extends z.ZodType>(
  schema: Schema,
  text: string,
): Result<z.output<Schema>, string> => {
  const found = jsonInAnswer(text);
  if (found === undefined) return err("The answer is not valid JSON.");
  if (!isRecord(found)) return err("The answer must be a JSON object.");
  const parsed = schema.safeParse(found);
  return parsed.success
    ? ok(parsed.data)
    : err(issueLine(parsed.error.issues[0]));
};
