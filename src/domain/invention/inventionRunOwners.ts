import { z } from "zod";

import type { InventionClaim } from "./inventionClaims.js";
import { inventionNodeIdSchema } from "./inventionLedger.js";
import type { InventionRunRow } from "./inventionRunJournal.js";

const COMMAND_WORDS = 8;
const WORD_LIMIT = 200;
const START_TIME = /^\d{1,32}$/u;
/** A dispatch claim's agent name: `ia-dispatch-<pid>-<start time, or 0>-<slot>`. */
const OWNED_AGENT = /^ia-dispatch-([1-9]\d{0,9})-(\d{1,32})-\d+$/u;
/** The brief IA appends to a planner, builder or reviewer command as its last word. */
const BRIEF_PATH = /(?:^|[/\\])\.ia[/\\]briefs[/\\]([^/\\]+)\.md$/u;
const REVIEWER_BRIEF = /^(?:(?:review|refute|panel|judge)-|critic)/u;

/** The line a call ends with when the operator's stop file kept it from starting more work. */
export const INVENTION_STOPPED =
  "Stopped: .ia/stop exists; remove it to go on.";

/** A process that owns a stage, a claim or a child run: its pid, and the start time that tells it from a later process with the same pid. */
export const processOwnerSchema = z.strictObject({
  pid: z.int().min(1),
  /** The start-time field of `/proc/<pid>/stat` as text; empty where it is unknown. */
  started: z.string().max(32),
});

/** Inferred type of {@link processOwnerSchema}. */
export type ProcessOwner = z.infer<typeof processOwnerSchema>;

/** One child run IA has under way, as kept in `.ia/active/<run_id>.json` until the run settles. */
export const activeRunSchema = z.strictObject({
  /** The token the run's processes carry in `REA_PROCESS_RUN_ID`. */
  run_id: z.string().regex(/^[0-9a-f-]{8,64}$/u),
  kind: z.enum(["planner", "builder", "reviewer", "test"]),
  node_id: inventionNodeIdSchema.exactOptional(),
  /** The first words of the command, for a reader; it is never run from here. */
  command: z.array(z.string().max(WORD_LIMIT)).max(COMMAND_WORDS),
  owner: processOwnerSchema,
  started_at: z.iso.datetime({ offset: true }),
});

/** Inferred type of {@link activeRunSchema}. */
export type ActiveRun = z.infer<typeof activeRunSchema>;

const isNodeId = (text: string): boolean =>
  inventionNodeIdSchema.safeParse(text).success;

/** The claim agent name of one dispatch slot of `owner`; an unknown start time is written as 0. */
export const ownerAgent = (owner: ProcessOwner, slot: number): string => {
  const started = START_TIME.test(owner.started) ? owner.started : "0";
  return `ia-dispatch-${owner.pid}-${started}-${slot}`;
};

/** The owner an agent name of {@link ownerAgent} names; undefined for any other name, such as a person's or the old `ia-dispatch-1`. */
export const agentOwner = (agent: string): ProcessOwner | undefined => {
  const match = OWNED_AGENT.exec(agent);
  const pid = match?.[1];
  const started = match?.[2];
  if (pid === undefined || started === undefined) return undefined;
  return { pid: Number(pid), started: started === "0" ? "" : started };
};

/**
 * What a command runs, read from its last word. A brief `plan-<node>` is a planner run of that
 * node, a brief named by a node id a builder run, and a brief of a read-only agent (`review-`,
 * `refute-`, `panel-`, `judge-`, `critic`) a reviewer run, of the node its second part names
 * when it names one. Any other command is a test.
 */
export const runSubjectOf = (
  command: readonly string[],
): { readonly kind: ActiveRun["kind"]; readonly node_id?: string } => {
  const name = BRIEF_PATH.exec(command.at(-1) ?? "")?.[1];
  if (name === undefined) return { kind: "test" };
  if (isNodeId(name)) return { kind: "builder", node_id: name };
  const planned = name.startsWith("plan-") ? name.slice("plan-".length) : "";
  if (isNodeId(planned)) return { kind: "planner", node_id: planned };
  if (!REVIEWER_BRIEF.test(name)) return { kind: "test" };
  const part = name.split("-")[1];
  return part !== undefined && isNodeId(part)
    ? { kind: "reviewer", node_id: part }
    : { kind: "reviewer" };
};

/** The record of a run that starts at `at`: its subject, and the first 8 words of its command, each cut to 200 characters. */
export const activeRunOf = (
  runId: string,
  command: readonly string[],
  owner: ProcessOwner,
  at: string,
): ActiveRun => {
  const subject = runSubjectOf(command);
  const words = command.slice(0, COMMAND_WORDS);
  return {
    run_id: runId,
    kind: subject.kind,
    ...(subject.node_id !== undefined && { node_id: subject.node_id }),
    command: words.map((word) => word.slice(0, WORD_LIMIT)),
    owner,
    started_at: at,
  };
};

/** Each distinct agent of the claims whose name names an owner, with that owner. */
export const ownersOfClaims = (
  claims: readonly InventionClaim[],
): { readonly agent: string; readonly owner: ProcessOwner }[] => {
  const owners = new Map<string, ProcessOwner>();
  for (const { agent } of claims) {
    const owner = agentOwner(agent);
    if (owner !== undefined) owners.set(agent, owner);
  }
  return [...owners].map(([agent, owner]) => ({ agent, owner }));
};

/** The claims apart: those of an agent in `dead`, a set of agent names, are dropped and the rest kept. */
export const claimsOfDeadOwners = (
  claims: readonly InventionClaim[],
  dead: ReadonlySet<string>,
): {
  readonly kept: InventionClaim[];
  readonly dropped: InventionClaim[];
} => ({
  kept: claims.filter((claim) => !dead.has(claim.agent)),
  dropped: claims.filter((claim) => dead.has(claim.agent)),
});

/** One limitation per node of `nodeIds` that one of the claims holds: dispatch passes such a leaf over. */
export const heldLeafNotes = (
  claims: readonly InventionClaim[],
  nodeIds: readonly string[],
): string[] =>
  nodeIds.flatMap((nodeId) => {
    const claim = claims.find((held) => held.node_id === nodeId);
    if (claim === undefined) return [];
    const owner = agentOwner(claim.agent);
    const who =
      owner === undefined
        ? claim.agent
        : `${claim.agent} (the IA process ${owner.pid}, which is running)`;
    return [
      `Leaf ${nodeId} was not dispatched: ${who} holds its claim until ${claim.expires_at}.`,
    ];
  });

/**
 * The journal row of a planner or builder run whose owner ended while it was under way. It is
 * `not_started`, so it counts as no build failure and no attempt. Undefined for a run that names
 * no node, and for a reviewer or test run, which the journal has no row for.
 */
export const interruptedRow = (
  run: ActiveRun,
  at: string,
): InventionRunRow | undefined => {
  if (run.node_id === undefined) return undefined;
  if (run.kind !== "planner" && run.kind !== "builder") return undefined;
  return {
    at,
    operation: "recover",
    kind: run.kind,
    node_id: run.node_id,
    attempts: 0,
    ok: false,
    not_started: true,
    reason: `interrupted: the IA process that started this run (pid ${run.owner.pid}) ended while it was under way`,
  };
};

/** What a recovery did, in one sentence; undefined when it found nothing to do. */
export const recoveryNote = (found: {
  readonly runs: number;
  readonly ended: number;
  readonly claims: number;
}): string | undefined =>
  found.runs === 0 && found.ended === 0 && found.claims === 0
    ? undefined
    : `IA recovered from an interrupted call: ${found.runs} run(s) were under way, ${found.ended} process(es) were ended, ${found.claims} claim(s) of a dead process were dropped.`;
