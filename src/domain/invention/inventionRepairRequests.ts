import { z } from "zod";
import * as L from "./inventionLedger.js";
import * as F from "./inventionRequestFields.js";
import { stalledSchema } from "./inventionRunFault.js";
import { inventionSpendSchema } from "./inventionSpend.js";
import { isUnintegratedSplit } from "./inventionStatus.js";
import { postOrder } from "./inventionTreeShape.js";

/** Input of the tool that repairs the nodes whose recorded build failed, or carries out one change order. */
export const repairInventionInputSchema = z.strictObject({
  workspace: F.workspace,
  node_ids: z
    .array(F.nodeId)
    .min(1)
    .max(32)
    .exactOptional()
    .describe(
      "Nodes whose failing test to repair; every split whose recorded build failed when omitted.",
    ),
  suspects: z
    .array(F.nodeId)
    .min(1)
    .max(64)
    .exactOptional()
    .describe(
      "Leaves the builder may change; IA ranks the built leaves upstream of the failing node when omitted.",
    ),
  change: L.inventionText(4000)
    .exactOptional()
    .describe(
      "A change order: what to change in the suspects when nothing fails yet. Needs exactly one node id, whose test command is the check, and suspects.",
    ),
  defects: z
    .boolean()
    .default(false)
    .describe(
      "True to take failing nodes and suspects from the open defects of .ia/defects.jsonl.",
    ),
  apply: z
    .boolean()
    .default(false)
    .describe(
      "False previews the failing nodes and their suspects and starts no process.",
    ),
  limit: z
    .int()
    .min(1)
    .max(20)
    .default(3)
    .describe("Most failing nodes handled in this call."),
  max_repairs: z
    .int()
    .min(1)
    .max(4)
    .default(2)
    .describe("Most builder runs for one failing node."),
  max_suspects: z
    .int()
    .min(1)
    .max(24)
    .default(8)
    .describe("Most leaves listed for the builder; the rest are counted."),
  require_red: z
    .boolean()
    .default(true)
    .describe(
      "True to refuse a changed leaf that has no new test failing on the old code.",
    ),
  timeout_ms: z
    .int()
    .min(1000)
    .max(3_600_000)
    .default(300_000)
    .describe("Time limit of each test command, in milliseconds."),
  max_usd: z
    .number()
    .positive()
    .max(10_000)
    .exactOptional()
    .describe(
      "Stop starting builder runs once the builder spend of this call reaches this many US dollars.",
    ),
});

/** Parsed input of the repair tool. */
export type RepairInventionInput = z.output<typeof repairInventionInputSchema>;

/** A built leaf the builder of a repair may change, and why IA suspects it: `files` are its source files, `test_files` everything else its build recorded. */
export interface RepairSuspect {
  readonly node_id: string;
  readonly title: string;
  readonly files: readonly string[];
  readonly test_files: readonly string[];
  readonly test_command?: readonly string[];
  readonly why: readonly string[];
}

/** What a repair starts from: the command that must pass, its output, and the change asked for in a change order. */
export interface RepairFailure {
  readonly command: readonly string[];
  readonly output: string;
  readonly change?: string;
}

/** One repair. `node_id` is the failing node and `test_files` are its own recorded test files, which a repair never changes; `omitted` counts the candidates left out of `suspects`; `nested` holds the folders of the nested inventions upstream. */
export interface RepairTarget {
  readonly workspace: string;
  readonly node_id: string;
  readonly failure: RepairFailure;
  readonly suspects: readonly RepairSuspect[];
  readonly omitted: number;
  readonly nested: readonly string[];
  readonly test_files: readonly string[];
  readonly require_red: boolean;
  readonly timeout_ms: number;
}

/** How the repair of one failing node ended. `changed` and `untested` hold ids of suspects (`untested`: changed with no new failing test, possible only without `require_red`); the other lists hold paths. */
export const repairedNodeSchema = z.strictObject({
  node_id: z.string(),
  attempts: z.int().min(0),
  repaired: z.boolean(),
  reason: z.string().exactOptional(),
  not_started: z.literal(true).exactOptional(),
  stalled: stalledSchema.exactOptional(),
  changed: z.array(z.string()).exactOptional(),
  tests_added: z.array(z.string()).exactOptional(),
  untested: z.array(z.string()).exactOptional(),
  restored: z.array(z.string()).exactOptional(),
  removed: z.array(z.string()).exactOptional(),
  spend: inventionSpendSchema.exactOptional(),
});

/** Inferred type of {@link repairedNodeSchema}. */
export type RepairedNode = z.infer<typeof repairedNodeSchema>;

/** Every way a repair call ends; `done` means every failing node it took was handled. */
export const REPAIR_STOPS = [
  "done",
  "limit",
  "budget",
  "journal_error",
  "not_started",
  "cancelled",
] as const;

const previewRowSchema = z.strictObject({
  node_id: z.string(),
  command: z.array(z.string()),
  suspects: z.array(z.string()),
  omitted: z.int().min(0),
});

/** What the repair tool reports: each node handled, why the call stopped, the nodes skipped, and the preview of a call that applies nothing. */
export const repairResultSchema = z.strictObject({
  nodes: z.array(repairedNodeSchema),
  stopped: z.enum(REPAIR_STOPS),
  skipped: z.array(
    z.strictObject({
      node_id: z.string(),
      reason: z.string(),
    }),
  ),
  preview: z.array(previewRowSchema).exactOptional(),
});

/** Inferred type of {@link repairResultSchema}. */
export type RepairResult = z.infer<typeof repairResultSchema>;

const isFailedSplit = (node: L.InventionNode | undefined): boolean =>
  node?.decision?.kind === "split" &&
  node.build?.passed === false &&
  !isUnintegratedSplit(node);

/** The default targets of a repair, in post-order: the splits with integration tests whose recorded build did not pass. A failed leaf is none: dispatch and replanning own it and its files may be gone, so it is repaired only when the caller names it. */
export const failingNodes = (ledger: L.InventionLedger): string[] =>
  postOrder(ledger.nodes).filter((id) => isFailedSplit(ledger.nodes[id]));

const REASON_CUT = 300;

/** The first line of a reason that holds text, cut to 300 characters. */
const firstLine = (reason = ""): string => {
  const line = reason.split("\n").find((text) => /\S/u.test(text));
  return (line ?? "no reason was given.").trim().slice(0, REASON_CUT);
};

const unrepairedNote = (node: RepairedNode): string[] =>
  node.repaired
    ? []
    : [`Node ${node.node_id} was not repaired: ${firstLine(node.reason)}`];

/** A failed repair is put back whole, so only a repair that holds leaves an untested change behind. */
const untestedNotes = (node: RepairedNode): string[] =>
  node.repaired
    ? (node.untested ?? []).map(
        (id) =>
          `Node ${id} was changed by the repair of node ${node.node_id} without a new failing test; review it.`,
      )
    : [];

type ShortStop = Exclude<RepairResult["stopped"], "done">;

const STOP_NOTES: Readonly<Record<ShortStop, string>> = {
  limit:
    "The limit was reached; repeat the call for the failing nodes that are left.",
  budget: "The builder spend reached max_usd, so IA stopped repairing.",
  journal_error: "IA stopped repairing because it could not record the run.",
  not_started: "The builder could not start, so IA stopped; fix it and rerun.",
  cancelled: "The run was cancelled.",
};

/** The limitations of a repair call: the nodes not repaired, the changes without a new failing test, the nodes skipped, then why the call stopped short. */
export const repairLimitations = (result: RepairResult): string[] => [
  ...result.nodes.flatMap(unrepairedNote),
  ...result.nodes.flatMap(untestedNotes),
  ...result.skipped.map(
    (entry) => `Node ${entry.node_id} was skipped: ${entry.reason}`,
  ),
  ...(result.stopped === "done" ? [] : [STOP_NOTES[result.stopped]]),
];
