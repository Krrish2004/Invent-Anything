import { z } from "zod";
import { openDefects } from "../../domain/invention/inventionDefects.js";
import {
  inventionText,
  type InventionLedger,
} from "../../domain/invention/inventionLedger.js";
import {
  evidenceIds,
  projectId,
  projectRevision,
  unknownDraft,
  type ProjectRecords,
} from "../../domain/invention/projectRecords.js";
import {
  inventionDefectsPath,
  readDefectRows,
} from "../../invention/InventionDefectStore.js";
import {
  attachedEvidenceIds,
  requireCurrentEvidence,
  selectedProject,
} from "./ProjectBundles.js";
import { questionStatus } from "../../domain/invention/coverageReview.js";
import {
  mutateProject,
  pageFields,
  selectionFields,
  writeFields,
} from "./ProjectRequirements.js";
import {
  latestRequirements,
  mapById,
  OPERATION,
  plainFile,
  projectOperation,
  projectValue,
  requireLinks,
} from "./ProjectStore.js";

const checkDraft = (
  draft: z.output<typeof unknownDraft>,
  records: ProjectRecords,
  ledger: InventionLedger,
) => {
  requireLinks(
    draft.requirement_ids,
    mapById(latestRequirements(records)?.rows ?? []),
    "requirement IDs",
  );
  requireLinks(draft.node_ids, new Set(Object.keys(ledger.nodes)), "node IDs");
  requireLinks(
    draft.evidence_ids,
    attachedEvidenceIds(records),
    "attached evidence IDs",
  );
};

export const unknownOperations = [
  projectOperation(
    "list_project_unknowns",
    "List remembered project questions, unresolved ledger blockers and open defect references.",
    z.strictObject({ ...selectionFields, ...pageFields }),
    true,
    async (input, signal) => {
      const { records, ledger, root, archive } = await selectedProject(
        input,
        signal,
      );
      const blockers = Object.values(ledger.nodes).flatMap(
        ({ node_id, decision }) =>
          decision?.kind === "blocked"
            ? [
                {
                  origin: "ledger",
                  node_id,
                  question: decision.constraint,
                  resolution_condition: decision.unblock_condition,
                },
              ]
            : [],
      );
      const unknowns = records.unknowns.map((row) => ({
        origin: "project",
        ...row,
        current_status: questionStatus(
          row,
          ledger.revision,
          latestRequirements(records)?.record_revision,
        ),
      }));
      if (archive === undefined) await plainFile(inventionDefectsPath(root));
      const defects =
        archive === undefined
          ? projectValue(await readDefectRows(root, OPERATION))
          : undefined;
      const open =
        archive?.project.open_defects ?? openDefects(defects?.rows ?? []);
      const rows = [
        ...unknowns,
        ...blockers,
        ...open.map((row) => ({
          origin: "defect",
          id: row.id,
          question: row.case,
          ...((row.owner ?? row.node_id) !== undefined && {
            node_id: row.owner ?? row.node_id,
          }),
          ...(row.reason !== undefined && { reason: row.reason }),
        })),
      ];
      return {
        revision: ledger.revision,
        total: rows.length,
        unknowns: rows.slice(input.offset, input.offset + input.limit),
        ...(defects !== undefined && { skipped_defect_rows: defects.skipped }),
      };
    },
  ),
  projectOperation(
    "record_project_unknown",
    "Record a project question, requirement links, evidence, a condition for resolution and the next step.",
    z.strictObject({ ...writeFields, unknown: unknownDraft }),
    false,
    ({ unknown, ...input }, signal) =>
      mutateProject(input, signal, ({ records, ledger }) => {
        if (records.unknowns.some((row) => row.id === unknown.id))
          throw new Error(
            `Unknown ${unknown.id} already exists. Use update_project_unknown.`,
          );
        checkDraft(unknown, records, ledger);
        const row = {
          ...unknown,
          status: "open" as const,
          updated_at: new Date().toISOString(),
        };
        records.unknowns.push(row);
        return { unknown: row };
      }),
  ),
  projectOperation(
    "update_project_unknown",
    "Replace the working details of a project question and reopen it for verification.",
    z.strictObject({ ...writeFields, unknown: unknownDraft }),
    false,
    ({ unknown, ...input }, signal) =>
      mutateProject(input, signal, ({ records, ledger }) => {
        const index = records.unknowns.findIndex(
          (row) => row.id === unknown.id,
        );
        const previous = records.unknowns[index];
        if (!previous)
          throw new Error(
            `Unknown ${unknown.id} was not recorded in this project.`,
          );
        checkDraft(unknown, records, ledger);
        const row = {
          ...unknown,
          status: "open" as const,
          updated_at: new Date().toISOString(),
          ...(previous.resolution !== undefined && {
            resolution: previous.resolution,
          }),
        };
        records.unknowns[index] = row;
        return { unknown: row };
      }),
  ),
  projectOperation(
    "verify_project_unknown",
    "Record the host's resolution assessment against attached evidence and the current ledger revision.",
    z.strictObject({
      ...writeFields,
      expected_revision: projectRevision,
      id: projectId,
      verdict: z.enum(["resolved", "still_open"]),
      explanation: inventionText(4000),
      evidence_ids: evidenceIds.min(1),
    }),
    false,
    ({ id, verdict, explanation, evidence_ids, ...input }, signal) =>
      mutateProject(input, signal, async ({ root, records, ledger }) => {
        const index = records.unknowns.findIndex((row) => row.id === id);
        const previous = records.unknowns[index];
        if (!previous)
          throw new Error(`Unknown ${id} was not recorded in this project.`);
        await requireCurrentEvidence(root, evidence_ids, records, {
          signal,
          grounded: verdict === "resolved",
        });
        const matrix = latestRequirements(records);
        const checked_at = new Date().toISOString();
        const unknown = {
          ...previous,
          updated_at: checked_at,
          status:
            verdict === "resolved" ? ("resolved" as const) : ("open" as const),
          resolution: {
            verdict,
            explanation,
            evidence_ids,
            ...(matrix && { requirement_version: matrix.record_revision }),
            checked_at,
            ledger_revision: ledger.revision,
          },
        };
        records.unknowns[index] = unknown;
        return { unknown };
      }),
  ),
] as const;
