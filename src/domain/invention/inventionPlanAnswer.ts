import { z } from "zod";
import { err, ok, type Result } from "../result.js";
import { decideInventionNodeInputSchema } from "./inventionDecideRequest.js";
import { recordInventionKnowledgeInputSchema } from "./inventionStartRequests.js";

const knowledgeSchema = recordInventionKnowledgeInputSchema.pick({
  what_it_is: true,
  what_it_does: true,
  how_it_works: true,
  sources: true,
});

const decisionSchema = decideInventionNodeInputSchema.shape.decision;

/** A planner's knowledge for a node. */
export type PlanKnowledge = z.output<typeof knowledgeSchema>;
/** A planner's decision for a node. */
export type PlanDecision = z.output<typeof decisionSchema>;

/** What a planner answered: knowledge (when the node needs it) and a decision. */
export interface PlanAnswer {
  readonly knowledge?: PlanKnowledge;
  readonly decision: PlanDecision;
}

const PLANNED_KINDS = ["split", "atomic_fact", "buildable", "blocked"];
const FENCE = /```(?:json)?\s*\n([\s\S]*?)```/u;

const tryJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Parse text that is JSON, JSON in a fenced block, or JSON with prose around it. */
const jsonIn = (text: string): unknown => {
  const whole = tryJson(text.trim());
  if (whole !== undefined) return whole;
  const fenced = FENCE.exec(text)?.[1];
  const inFence = fenced === undefined ? undefined : tryJson(fenced.trim());
  if (inFence !== undefined) return inFence;
  const open = text.indexOf("{");
  const close = text.lastIndexOf("}");
  return open >= 0 && close > open
    ? tryJson(text.slice(open, close + 1))
    : undefined;
};

/** Unwrap the claude `--output-format json` envelope: structured_output wins, else the result text. */
const unwrap = (value: unknown, depth = 0): Result<unknown, string> => {
  if (!isRecord(value) || "decision" in value || depth > 2) return ok(value);
  if (value["is_error"] === true)
    return err(
      `The planner reported an error: ${String(value["result"] ?? "unknown").slice(0, 300)}`,
    );
  if (isRecord(value["structured_output"]))
    return unwrap(value["structured_output"], depth + 1);
  if (typeof value["result"] !== "string") return ok(value);
  const inner = jsonIn(value["result"]);
  return inner === undefined
    ? err("The planner's result text holds no JSON object.")
    : unwrap(inner, depth + 1);
};

const issueText = (issue: z.core.$ZodIssue, prefix: string): string => {
  const path = [prefix, ...issue.path.map(String)].join(".");
  return `${path}: ${issue.message}`;
};

/** Parse a planner's output into validated knowledge and decision; errors are short enough to feed back. */
export const parsePlanAnswer = (text: string): Result<PlanAnswer, string> => {
  const found = jsonIn(text);
  if (found === undefined) return err("The answer is not valid JSON.");
  const unwrapped = unwrap(found);
  if (!unwrapped.ok) return unwrapped;
  const body = unwrapped.value;
  if (!isRecord(body)) return err("The answer must be a JSON object.");
  const extra = Object.keys(body).filter(
    (key) => key !== "knowledge" && key !== "decision",
  );
  if (extra.length > 0)
    return err(
      `Unknown top-level field "${extra[0]}"; use knowledge and decision.`,
    );
  const kind = isRecord(body["decision"]) ? body["decision"]["kind"] : null;
  if (typeof kind === "string" && !PLANNED_KINDS.includes(kind))
    return err(
      `decision.kind "${kind}" is not allowed; use split, buildable, atomic_fact or blocked.`,
    );
  const decision = decisionSchema.safeParse(body["decision"]);
  if (!decision.success)
    return err(
      issueText(decision.error.issues[0] as z.core.$ZodIssue, "decision"),
    );
  if (body["knowledge"] === undefined) return ok({ decision: decision.data });
  const knowledge = knowledgeSchema.safeParse(body["knowledge"]);
  if (!knowledge.success)
    return err(
      issueText(knowledge.error.issues[0] as z.core.$ZodIssue, "knowledge"),
    );
  return ok({ knowledge: knowledge.data, decision: decision.data });
};
