import { err, ok, type Result } from "../result.js";
import {
  inventInputSchema,
  type InventInput,
} from "./inventionInventRequests.js";
import type { NestedRunnerKind } from "./inventionNestedSource.js";

/** The words that mark a goal as a nested invention's; a planner or a test can look for them. */
export const NESTED_GOAL_MARK = "one self-contained part of a larger invention";

/** What the parent's leaf says about its nested invention. */
export interface NestedPart {
  readonly title: string;
  readonly goal: string;
  /** The interface the parent decided for the leaf. */
  readonly interface: string;
  /** The nested invention's folder, relative to the parent workspace. */
  readonly path: string;
  readonly runner?: NestedRunnerKind;
}

/** The most characters a goal may have, read from the request schema so it cannot fall behind it. */
const GOAL_LIMIT = inventInputSchema.shape.goal.maxLength ?? 4000;

const PART_NOTE = `\n\nThis invention is ${NESTED_GOAL_MARK}. It lives in its own folder: every path here is relative to that folder, and it cannot use files outside it.`;

const INTERFACE_HEAD = "\n\nInterface the larger invention relies on:\n";

/** Why a nested invention is not started once the shared budget is spent. */
const NO_BUDGET = "no budget is left for the nested invention";

/** The text cut to the limit, the cut marked; it never ends on half of a surrogate pair. */
const cut = (text: string, limit: number): string => {
  if (text.length <= limit) return text;
  const kept = text.slice(0, Math.max(0, limit - 1));
  const last = kept.charCodeAt(kept.length - 1);
  const whole = last >= 0xd800 && last <= 0xdbff ? kept.slice(0, -1) : kept;
  return `${whole}…`;
};

/**
 * The text as the nested invention reads it: the folder's own prefix is taken off every path that
 * starts with it. A path starts where no letter, digit, underscore, dot, slash or hyphen stands
 * before it, so with the folder `mm`, `mm/src/a.h` becomes `src/a.h` and `comm/x` stays. Where no
 * letter, digit or underscore follows the prefix, `./` takes its place, so a bare `mm/` still
 * names the folder and `mm/.config` becomes `./.config`.
 */
const insideFolder = (text: string, path: string): string => {
  const folder = path.replace(/^(?:\.\/)+|\/+$/gu, "");
  if (folder === "" || folder === ".") return text;
  const escaped = folder.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  // The group inside the lookahead holds the character after the prefix when a name starts there.
  const prefix = new RegExp(
    `(?<![\\p{L}\\p{N}_./-])${escaped}/(?=([\\p{L}\\p{N}_])?)`,
    "gu",
  );
  return text.replace(prefix, (_all, next?: string) =>
    next === undefined ? "./" : "",
  );
};

/**
 * The goal of a nested invention: the part's goal, a paragraph that says it is a self-contained
 * part in its own folder, and the interface the parent decided. In the goal and in the interface
 * the paths are made relative to the folder. The two are cut so the whole fits a goal: each may
 * fill half of the room, and a short one leaves the rest to the other.
 */
export const nestedGoal = (part: NestedPart): string => {
  const goal = insideFolder(part.goal, part.path).trim();
  const relied = insideFolder(part.interface, part.path).trim();
  if (relied === "")
    return `${cut(goal, GOAL_LIMIT - PART_NOTE.length)}${PART_NOTE}`;
  const room = GOAL_LIMIT - PART_NOTE.length - INTERFACE_HEAD.length;
  const kept = cut(goal, Math.max(Math.floor(room / 2), room - relied.length));
  const rest = cut(relied, room - kept.length);
  return `${kept}${PART_NOTE}${INTERFACE_HEAD}${rest}`;
};

/**
 * The request a parent's invent run sends to a nested invention. `workspace` is the child's
 * folder. The planner and the builder are the parent request's, else the parent config's; the
 * runner is the part's, else the request's; `budgetUsd` is what is left of the one shared budget.
 * A budget of zero or less is refused in words of its own, because the request schema would name
 * `max_usd`, a value the user never passed. A value the request schema refuses comes back as text,
 * `<path>: <message>`, never as a throw.
 */
export const nestedChildRequest = (from: {
  readonly part: NestedPart;
  readonly workspace: string;
  readonly request: InventInput;
  readonly config?: { readonly planner?: unknown; readonly builder?: unknown };
  readonly budgetUsd?: number;
}): Result<InventInput, string> => {
  const { part, workspace, request, config, budgetUsd } = from;
  if (budgetUsd !== undefined && budgetUsd <= 0) return err(NO_BUDGET);
  const planner = request.planner ?? config?.planner;
  const builder = request.builder ?? config?.builder;
  const runner = part.runner ?? request.runner;
  const parsed = inventInputSchema.safeParse({
    workspace,
    name: part.title,
    goal: nestedGoal(part),
    ...(planner !== undefined && { planner }),
    ...(builder !== undefined && { builder }),
    max_nodes: request.max_nodes,
    rounds: request.rounds,
    verify: request.verify,
    ...(runner !== undefined && { runner }),
    ...(budgetUsd !== undefined && { max_usd: budgetUsd }),
    ...(request.nested === true && { nested: true }),
    ...(request.repair === true && { repair: true }),
    ...(request.wait_limit_minutes !== undefined && {
      wait_limit_minutes: request.wait_limit_minutes,
    }),
  });
  if (parsed.success) return ok(parsed.data);
  const [issue] = parsed.error.issues;
  if (issue === undefined) return err("the nested request is not valid");
  const path = issue.path.map(String).join(".");
  return err(path === "" ? issue.message : `${path}: ${issue.message}`);
};
