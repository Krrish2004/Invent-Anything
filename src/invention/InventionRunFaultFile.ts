import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import writeFileAtomic from "write-file-atomic";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  parseClaudeEnvelope,
  spendFromEnvelope,
} from "../domain/invention/inventionClaudeEnvelope.js";
import { inventionNodeIdSchema } from "../domain/invention/inventionLedger.js";
import {
  runFaultSchema,
  type RunFault,
} from "../domain/invention/inventionRunFault.js";
import { envelopeFault } from "../domain/invention/inventionRunFaultEnvelope.js";
import { err, ok, type Result } from "../domain/result.js";

/** The agent brief names `InventionAgentBriefFile.ts` admits; it exports neither its pattern nor its limit. */
const AGENT_BRIEF_NAME =
  /^(?:review|refute|panel|judge|critic)(?:-[A-Za-z0-9.]{1,64}){0,2}$/u;
const NAME_LIMIT = 120;
const PLAN_PREFIX = "plan-";

const refuse = (operation: string, userMessage: string) =>
  err<AnalysisError>(new AnalysisInputError(operation, { userMessage }));

const errorCode = (cause: unknown): string => {
  if (typeof cause === "object" && cause !== null && "code" in cause)
    return String(cause.code);
  return cause instanceof Error ? cause.message : String(cause);
};

/** True for a brief a fault file may lie beside: a node id, `plan-` and a node id, or an agent brief name. */
const isBriefName = (briefId: string): boolean => {
  const nodeId = briefId.startsWith(PLAN_PREFIX)
    ? briefId.slice(PLAN_PREFIX.length)
    : briefId;
  return (
    inventionNodeIdSchema.safeParse(nodeId).success ||
    (briefId.length <= NAME_LIMIT && AGENT_BRIEF_NAME.test(briefId))
  );
};

/** The fault a file's text records, or null when the text is not one. */
const faultOf = (text: string): RunFault | null => {
  try {
    const parsed = runFaultSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

/**
 * The fault file of a brief: `<name>.md` gives `<name>.fault.json`. Any other name gets the ending
 * appended, so the fault never replaces the brief itself.
 */
export const faultFileOf = (briefPath: string): string =>
  `${briefBase(briefPath)}.fault.json`;

const briefBase = (path: string): string => path.replace(/\.md$/u, "");

/**
 * Atomically writes the fault beside its brief, where IA takes it after the run. A preset command
 * calls this when claude's envelope is a run fault; a failed write rejects, as its cost file's does.
 */
export const writeInventionRunFault = async (
  briefPath: string,
  fault: RunFault,
): Promise<void> => {
  await writeFileAtomic(faultFileOf(briefPath), JSON.stringify(fault), {
    encoding: "utf8",
  });
};

/**
 * What a preset command does with claude's output once the cost file is written: when the result
 * envelope is a run fault, write it beside the brief; else remove a fault file an earlier run on
 * that brief left, so the file always speaks of the latest run. Returns the fault it wrote.
 */
export const recordRunFault = async (
  briefPath: string,
  stdout: string,
  now: Date = new Date(),
): Promise<RunFault | undefined> => {
  const envelope = parseClaudeEnvelope(stdout);
  const fault = envelope === null ? undefined : envelopeFault(envelope, now);
  if (fault === undefined) await rm(faultFileOf(briefPath), { force: true });
  else await writeInventionRunFault(briefPath, fault);
  return fault;
};

/** Keep all three presets' files beside the brief, including briefs without a .md suffix. */
export const recordPresetRun = async (
  briefPath: string,
  stdout: string,
  answer?: string,
): Promise<void> => {
  const base = briefBase(briefPath);
  if (answer !== undefined) await writeFile(`${base}.answer.json`, answer);
  const spend = spendFromEnvelope(stdout);
  if (spend !== null)
    await writeFile(`${base}.cost.json`, JSON.stringify(spend));
  await recordRunFault(briefPath, stdout);
};

/**
 * Reads and removes `<workspace>/.ia/briefs/<briefId>.fault.json`, the run fault of the run on
 * that brief; null when absent. A fault file is advice: one that is not a run fault is removed
 * and read as none, never refused.
 */
export const takeInventionRunFault = async (
  workspace: string,
  briefId: string,
  operation: string,
): Promise<Result<RunFault | null, AnalysisError>> => {
  if (!isBriefName(briefId))
    return refuse(operation, `"${briefId}" is not an invention brief name.`);
  const path = faultFileOf(join(workspace, ".ia", "briefs", `${briefId}.md`));
  try {
    const text = await readFile(path, "utf8");
    await rm(path, { force: true });
    return ok(faultOf(text));
  } catch (cause: unknown) {
    return errorCode(cause) === "ENOENT"
      ? ok(null)
      : refuse(operation, `Cannot read ${path}: ${errorCode(cause)}`);
  }
};
