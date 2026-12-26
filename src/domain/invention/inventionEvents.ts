import { z } from "zod";
import { err, ok } from "../result.js";
import type { Result } from "../result.js";
import {
  decideInventionNodeInputSchema,
  decisionInputOf,
} from "./inventionDecideRequest.js";
import * as L from "./inventionLedger.js";
import type { InventionLedger } from "./inventionLedger.js";
import { applyInventionCommand } from "./inventionMethod.js";
import type { InventionCommand } from "./inventionMethod.js";
import { startInvention } from "./inventionUnderstanding.js";

const nodeId = L.inventionNodeIdSchema;
// The ledger's own build field schemas, so every outcome field the ledger records
// also logs and replays; a field added to the build is added here by name.
const outcome = L.inventionBuildSchema.pick({
  passed: true,
  files: true,
  test_files: true,
  test_command: true,
  exit_code: true,
  duration_ms: true,
  interface_digest: true,
  mutation: true,
  reused_from: true,
  mounted_from: true,
  batched: true,
  pin: true,
});

/** One logged IA event: a numbered, timestamped, accepted command. */
export const inventionEventSchema = z.strictObject({
  revision: z.int().min(1),
  at: z.iso.datetime({ offset: true }),
  operation: z.string().min(1),
  command: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("start"),
      name: L.inventionText(200),
      goal: L.inventionText(4000),
      architecture_first: L.inventionLedgerSchema.shape.architecture_first,
      base_commit: L.inventionLedgerSchema.shape.base_commit,
    }),
    z.strictObject({
      kind: z.literal("record_knowledge"),
      node_id: nodeId,
      knowledge: L.inventionKnowledgeSchema,
    }),
    z.strictObject({
      kind: z.literal("decide"),
      node_id: nodeId,
      decision: decideInventionNodeInputSchema.shape.decision,
    }),
    z.strictObject({
      kind: z.literal("record_build"),
      node_id: nodeId,
      outcome,
    }),
    z.strictObject({
      kind: z.literal("insert"),
      anchor: nodeId,
      side: z.enum(["after", "before"]),
      title: L.inventionText(200),
      goal: L.inventionText(4000),
      integration: z.enum(["none", "tests"]).exactOptional(),
    }),
    z.strictObject({
      kind: z.literal("depend"),
      node_id: nodeId,
      on: nodeId,
    }),
  ]),
});

/** Inferred type of {@link inventionEventSchema}. */
export type InventionEvent = z.output<typeof inventionEventSchema>;

const refuse = (event: InventionEvent, why: string) =>
  err(`Event at revision ${event.revision} (${event.operation}): ${why}`);

const step = (
  ledger: InventionLedger,
  event: InventionEvent,
): Result<InventionLedger, string> => {
  const { command } = event;
  if (command.kind === "start") return refuse(event, "a second start event.");
  const domain: InventionCommand =
    command.kind === "decide"
      ? { ...command, decision: decisionInputOf(command.decision) }
      : command;
  const applied = applyInventionCommand(ledger, domain);
  return applied.ok
    ? ok(applied.value)
    : refuse(event, `${applied.error.rule}: ${applied.error.message}`);
};

/** Rebuild the ledger by replaying an event log from its start event; any refusal or revision gap names the event. */
export const replayInventionEvents = (
  events: readonly InventionEvent[],
): Result<InventionLedger, string> => {
  const [first, ...rest] = events;
  if (first === undefined) return err("The event log is empty.");
  const { command } = first;
  if (command.kind !== "start")
    return refuse(first, "the first event must be start.");
  let ledger: InventionLedger = {
    ...startInvention(command.name, command.goal, command.architecture_first),
    ...(command.base_commit === undefined
      ? {}
      : { base_commit: command.base_commit }),
  };
  const check = (event: InventionEvent) =>
    event.revision === ledger.revision
      ? ok(null)
      : refuse(event, `expected the ledger at revision ${ledger.revision}.`);
  const started = check(first);
  if (!started.ok) return started;
  for (const event of rest) {
    const next = step(ledger, event);
    if (!next.ok) return next;
    ledger = next.value;
    const checked = check(event);
    if (!checked.ok) return checked;
  }
  return ok(ledger);
};
