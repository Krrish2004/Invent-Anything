import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { inventionArchitecture } from "../../domain/invention/inventionArchitecture.js";
import { liveClaims } from "../../domain/invention/inventionClaims.js";
import { replayInventionEvents } from "../../domain/invention/inventionEvents.js";
import { inventionNodeIdSchema } from "../../domain/invention/inventionLedger.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import {
  projectDigest,
  projectId,
  projectRevision,
  projectWorkspace,
} from "../../domain/invention/projectRecords.js";
import {
  inventionClaimsPath,
  readInventionClaims,
} from "../../invention/InventionClaimsFile.js";
import {
  inventionEventLogPath,
  readInventionEvents,
} from "../../invention/InventionEventLog.js";
import { loadProjectArchive, selectedProject } from "./ProjectBundles.js";
import { compareRows, selectionFields } from "./ProjectRequirements.js";
import {
  checkExpected,
  latestRequirements,
  loadProjectLedger,
  loadProjectRecords,
  lockedProject,
  OPERATION,
  plainFile,
  projectOperation,
  projectRoot,
  projectValue,
  readProjectJson,
  requireLinks,
  sessionPath,
  writeProjectJson,
} from "./ProjectStore.js";

const selection = z.strictObject({
  workspace: projectWorkspace,
  revision: projectRevision,
  node_id: inventionNodeIdSchema.optional(),
  requirement_id: projectId.optional(),
  bundle_sha256: projectDigest.optional(),
  selected_at: z.iso.datetime({ offset: true }),
});
const session = z.strictObject({ selection: selection.nullable() });
const sessionNow = async (root: string, signal: AbortSignal) => {
  const existing = await readProjectJson(sessionPath(root), signal);
  return existing === undefined ? { selection: null } : session.parse(existing);
};

const replayAt = (
  events: Parameters<typeof replayInventionEvents>[0],
  revision: number,
) => {
  const found = events.filter((event) => event.revision <= revision);
  const replay = replayInventionEvents(found);
  if (!replay.ok || replay.value.revision !== revision)
    throw new Error(
      `Cannot replay ledger revision ${revision}. Verify that the complete event log is available.`,
    );
  return replay.value;
};

const checkpointSite = z.strictObject({
  checkpoint_id: projectId,
  bundle_sha256: projectDigest.optional(),
});
type CheckpointSite = z.output<typeof checkpointSite>;
const findCheckpoint = async (
  root: string,
  site: CheckpointSite,
  signal: AbortSignal,
) => {
  const records =
    site.bundle_sha256 === undefined
      ? await loadProjectRecords(root, signal)
      : (await loadProjectArchive(root, site.bundle_sha256, signal)).project
          .records;
  const checkpoint = records.checkpoints.find(
    ({ id }) => id === site.checkpoint_id,
  );
  if (checkpoint === undefined)
    throw new Error(
      `Acceptance checkpoint ${site.checkpoint_id} is not recorded in the selected project.`,
    );
  return checkpoint;
};

export const navigationOperations = [
  projectOperation(
    "get_project_context",
    "Read explicit workspace or archived revision context with architecture, progress, active claims and the latest checkpoint.",
    z.strictObject({
      ...selectionFields,
      view: z.enum(["summary", "architecture", "node"]).default("summary"),
      node_id: inventionNodeIdSchema.optional(),
    }),
    true,
    async (input, signal) => {
      const { root, ledger, archive, records } = await selectedProject(
        input,
        signal,
      );
      const base = {
        revision: ledger.revision,
        record_revision: records.record_revision,
        workspace: root,
        ...(archive && { bundle_sha256: archive.bundle_sha256 }),
      };
      if (input.view === "architecture")
        return {
          ...base,
          architecture:
            archive?.project.architecture ?? inventionArchitecture(ledger),
        };
      if (input.view === "node") {
        const id = input.node_id;
        if (!id || !Object.hasOwn(ledger.nodes, id))
          throw new Error("Supply a node_id present in the selected project.");
        return { ...base, node: ledger.nodes[id] };
      }
      if (archive === undefined) await plainFile(inventionClaimsPath(root));
      const claims =
        archive === undefined
          ? liveClaims(
              projectValue(await readInventionClaims(root, OPERATION)),
              new Date(),
            )
          : [];
      const progress = projectInvention(ledger);
      return {
        ...base,
        name: ledger.name,
        phase: progress.phase,
        next: progress.next,
        active_claims: claims,
        requirements: latestRequirements(records)?.rows.length ?? 0,
        latest_checkpoint: records.checkpoints.at(-1) ?? null,
        evidence_count: new Set(
          records.attachments.flatMap((link) => link.evidence_ids),
        ).size,
        ...(archive && {
          replay: archive.project.events.length > 0 ? "matched" : "absent",
        }),
      };
    },
  ),
  projectOperation(
    "project_session",
    "Read or set a workspace-local navigation selection, including an explicit second workspace or archived revision.",
    z.strictObject({
      workspace: projectWorkspace,
      action: z.enum(["get", "select"]).default("get"),
      target_workspace: projectWorkspace.optional(),
      expected_revision: projectRevision.optional(),
      node_id: inventionNodeIdSchema.optional(),
      requirement_id: projectId.optional(),
      bundle_sha256: projectDigest.optional(),
    }),
    false,
    async (input, signal) => {
      const root = await projectRoot(input.workspace);
      if (input.action === "get") {
        if (
          input.target_workspace ||
          input.node_id ||
          input.requirement_id ||
          input.bundle_sha256 ||
          input.expected_revision
        )
          throw new Error(
            "Use action=select when supplying a workspace, node, requirement, bundle or revision to select.",
          );
        const saved = await sessionNow(root, signal);
        return { workspace: root, ...saved };
      }
      const selected = await selectedProject(
        { ...input, workspace: input.target_workspace ?? root },
        signal,
      );
      if (input.node_id !== undefined)
        requireLinks(
          [input.node_id],
          new Set(Object.keys(selected.ledger.nodes)),
          "node IDs",
        );
      if (input.requirement_id !== undefined)
        requireLinks(
          [input.requirement_id],
          new Set(
            latestRequirements(selected.records)?.rows.map((row) => row.id),
          ),
          "requirement IDs",
        );
      const saved = session.parse({
        selection: {
          workspace: selected.root,
          revision: selected.ledger.revision,
          selected_at: new Date().toISOString(),
          ...(input.node_id !== undefined && { node_id: input.node_id }),
          ...(input.requirement_id !== undefined && {
            requirement_id: input.requirement_id,
          }),
          ...(input.bundle_sha256 !== undefined && {
            bundle_sha256: input.bundle_sha256,
          }),
        },
      });
      return lockedProject(root, signal, async () => {
        await writeProjectJson(sessionPath(root), saved, signal);
        return { workspace: root, ...saved };
      });
    },
  ),
  projectOperation(
    "reset_project_session",
    "Clear the saved navigation selection while preserving durable project records.",
    z.strictObject({ workspace: projectWorkspace }),
    false,
    async ({ workspace }, signal) => {
      const root = await projectRoot(workspace);
      return lockedProject(root, signal, async () => {
        const previous = await sessionNow(root, signal);
        if (previous.selection !== null)
          await writeProjectJson(
            sessionPath(root),
            { selection: null },
            signal,
          );
        return {
          workspace: root,
          selection: null,
          reset: previous.selection !== null,
        };
      });
    },
  ),
  projectOperation(
    "compare_project_revisions",
    "Replay two ledger revisions and report changed decisions, knowledge, builds and node identity.",
    z.strictObject({
      ...selectionFields,
      from_revision: projectRevision,
      to_revision: projectRevision.optional(),
    }),
    true,
    async (input, signal) => {
      const { root, ledger, archive } = await selectedProject(input, signal);
      if (archive === undefined) await plainFile(inventionEventLogPath(root));
      const events =
        archive?.project.events ??
        projectValue(await readInventionEvents(root, OPERATION));
      const toRevision = input.to_revision ?? ledger.revision;
      if (toRevision < input.from_revision || toRevision > ledger.revision)
        throw new Error(
          "Select revisions in order at or before the selected ledger revision.",
        );
      if (!isDeepStrictEqual(replayAt(events, ledger.revision), ledger))
        throw new Error(
          "The project event log differs from the selected ledger. Verify and reconcile it before comparing revisions.",
        );
      if (archive === undefined)
        checkExpected(
          (await loadProjectLedger(root)).revision,
          ledger.revision,
        );
      const from = replayAt(events, input.from_revision);
      const to = replayAt(events, toRevision);
      const rows = (source: typeof ledger) =>
        Object.values(source.nodes).map((node) => ({
          id: node.node_id,
          ...node,
        }));
      const changes = compareRows(rows(from), rows(to));
      const fields = [
        "title",
        "goal",
        "knowledge",
        "decision",
        "build",
      ] as const;
      return {
        from_revision: from.revision,
        to_revision: to.revision,
        added: changes.added,
        removed: changes.removed,
        changed: changes.changed.map((id) => ({
          node_id: id,
          fields: fields.filter(
            (field) =>
              !isDeepStrictEqual(
                from.nodes[id]?.[field],
                to.nodes[id]?.[field],
              ),
          ),
        })),
      };
    },
  ),
  projectOperation(
    "compare_product_versions",
    "Compare recorded acceptance checkpoints and report metric differences for equivalent workloads and environments.",
    z.strictObject({
      workspace: projectWorkspace,
      left: checkpointSite,
      right: checkpointSite,
    }),
    true,
    async ({ workspace, left, right }, signal) => {
      const root = await projectRoot(workspace);
      const baseline = await findCheckpoint(root, left, signal);
      const candidate = await findCheckpoint(root, right, signal);
      const comparable =
        baseline.workload === candidate.workload &&
        baseline.outcome === "passed" &&
        candidate.outcome === "passed" &&
        baseline.execution !== "untested" &&
        baseline.execution === candidate.execution &&
        (baseline.environment.version !== undefined ||
          baseline.environment.sha256 !== undefined) &&
        isDeepStrictEqual(baseline.environment, candidate.environment);
      const metrics = comparable
        ? baseline.measurements.flatMap((before) => {
            const after = candidate.measurements.find(
              (value) =>
                value.name === before.name && value.unit === before.unit,
            );
            return after === undefined
              ? []
              : [
                  {
                    name: before.name,
                    unit: before.unit,
                    baseline: before.value,
                    candidate: after.value,
                    delta: after.value - before.value,
                  },
                ];
          })
        : [];
      return {
        baseline,
        candidate,
        comparable,
        metrics,
        limitation:
          "Recorded observations do not establish equivalence or product delivery. Compare original checks and measurement conditions before drawing conclusions.",
      };
    },
  ),
] as const;
