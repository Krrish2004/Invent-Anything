import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import {
  coverageOf,
  questionStatus,
  coverageFindings,
  coverageRecipe,
  runCoverageReview,
} from "../../domain/invention/coverageReview.js";
import {
  checkpointDraft,
  projectDigest,
  projectRecordRevision,
  projectRevision,
  projectWorkspace,
  requirement,
  type ProjectRecords,
  type Requirement,
} from "../../domain/invention/projectRecords.js";
import {
  attachedEvidenceIds,
  requireCurrentEvidence,
  selectedProject,
} from "./ProjectBundles.js";
import {
  checkExpected,
  latestRequirements,
  loadProjectLedger,
  loadProjectRecords,
  lockedProject,
  mapById,
  projectOperation,
  projectRoot,
  requireLinks,
  requireUnique,
  saveProjectRecords,
} from "./ProjectStore.js";

export const selectionFields = {
  workspace: projectWorkspace,
  bundle_sha256: projectDigest.optional(),
  expected_revision: projectRevision.optional(),
};
export const pageFields = {
  offset: z.int().nonnegative().default(0),
  limit: z.int().min(1).max(500).default(100),
};
export const writeFields = {
  workspace: projectWorkspace,
  expected_revision: projectRevision.optional(),
  expected_record_revision: projectRecordRevision.optional(),
};

export const mutateProject = async (
  request: {
    workspace: string;
    expected_revision?: number | undefined;
    expected_record_revision?: number | undefined;
  },
  signal: AbortSignal,
  edit: (scope: {
    root: string;
    ledger: InventionLedger;
    records: ProjectRecords;
  }) => Promise<Record<string, unknown>> | Record<string, unknown>,
) => {
  const root = await projectRoot(request.workspace);
  await loadProjectLedger(root);
  return lockedProject(root, signal, async () => {
    const ledger = await loadProjectLedger(root);
    const records = await loadProjectRecords(root, signal);
    checkExpected(ledger.revision, request.expected_revision);
    checkExpected(
      records.record_revision,
      request.expected_record_revision,
      "project records",
    );
    const result = await edit({ root, ledger, records });
    return {
      ...result,
      revision: ledger.revision,
      record_revision: await saveProjectRecords(root, records, signal),
    };
  });
};

export const matrixVersion = (
  records: ProjectRecords,
  version: number | undefined,
) => {
  const found =
    version === undefined
      ? latestRequirements(records)
      : records.requirement_versions.find(
          (row) => row.record_revision === version,
        );
  if (version !== undefined && found === undefined)
    throw new Error(
      `Requirement ledger version ${version} was not recorded in this project.`,
    );
  return found;
};

export const compareRows = <T extends { id: string }>(
  before: readonly T[],
  after: readonly T[],
) => {
  const previous = mapById(before);
  const current = mapById(after);
  return {
    added: after.filter((row) => !previous.has(row.id)).map(({ id }) => id),
    removed: before.filter((row) => !current.has(row.id)).map(({ id }) => id),
    changed: after
      .filter(
        (row) =>
          previous.has(row.id) && !isDeepStrictEqual(previous.get(row.id), row),
      )
      .map(({ id }) => id),
  };
};

const checkedRequirement = (
  row: Requirement,
  ledger: InventionLedger,
  attached: ReadonlySet<string>,
) => {
  requireLinks(row.node_ids, new Set(Object.keys(ledger.nodes)), "node IDs");
  requireLinks(row.evidence_ids, attached, "attached evidence IDs");
  if (row.disposition !== "required" && row.scope_reason === undefined)
    throw new Error(
      `Requirement ${row.id} needs a source-backed reason for its scope disposition.`,
    );
};

const buildMatrixInput = z
  .strictObject({
    ...writeFields,
    requirements: z.array(requirement).min(1).max(2048).optional(),
    restore: z
      .strictObject({
        from_record_revision: projectRevision,
        mode: z.enum(["preview", "apply"]),
      })
      .optional(),
  })
  .refine(
    ({ requirements, restore }) => !!requirements !== !!restore,
    "Supply either requirements or restore.",
  )
  .refine(
    ({ restore, expected_revision, expected_record_revision }) =>
      !restore ||
      (expected_revision !== undefined &&
        expected_record_revision !== undefined),
    "Restore requires expected_revision and expected_record_revision.",
  )
  .meta({
    if: { required: ["restore"] },
    // oxlint-disable-next-line unicorn/no-thenable -- JSON Schema conditional keyword
    then: {
      required: ["expected_revision", "expected_record_revision"],
      not: { required: ["requirements"] },
    },
    else: { required: ["requirements"] },
  });

const buildMatrix = async (
  input: z.output<typeof buildMatrixInput>,
  signal: AbortSignal,
) => {
  const { restore } = input;
  const prepare = async ({
    root,
    ledger,
    records,
  }: {
    root: string;
    ledger: InventionLedger;
    records: ProjectRecords;
  }) => {
    const requirements = restore
      ? matrixVersion(records, restore.from_record_revision)?.rows
      : input.requirements;
    if (!requirements?.length)
      throw new Error("Supply a nonempty requirement matrix.");
    requireUnique(
      requirements.map((row) => row.id),
      "Requirement IDs",
    );
    const evidence = attachedEvidenceIds(records);
    for (const row of requirements) checkedRequirement(row, ledger, evidence);
    const version = records.record_revision + 1;
    const result = {
      requirement_version: version,
      requirements: requirements.length,
    };
    let changes;
    if (restore) {
      const current = latestRequirements(records);
      if (!current || restore.from_record_revision >= current.record_revision)
        throw new Error("Restore requires an earlier requirement matrix.");
      const ids = new Set(requirements.flatMap((row) => row.evidence_ids));
      await requireCurrentEvidence(root, [...ids], records, {
        signal,
        grounded: false,
      });
      changes = { ...restore, ...compareRows(current.rows, requirements) };
      if (restore.mode === "preview")
        return {
          ...result,
          requirement_version: current.record_revision,
          restore: changes,
        };
    }
    records.requirement_versions.push({
      record_revision: version,
      ledger_revision: ledger.revision,
      recorded_at: new Date().toISOString(),
      rows: requirements,
    });
    return changes ? { ...result, restore: changes } : result;
  };
  if (restore?.mode !== "preview") return mutateProject(input, signal, prepare);
  const scope = await selectedProject(input, signal);
  const record_revision = scope.records.record_revision;
  checkExpected(
    record_revision,
    input.expected_record_revision,
    "project records",
  );
  return {
    ...(await prepare(scope)),
    revision: scope.ledger.revision,
    record_revision,
  };
};

async function checkCoverageEvidence(
  {
    root,
    records,
    ledger,
    archive,
  }: Awaited<ReturnType<typeof selectedProject>>,
  signal: AbortSignal,
) {
  const revision = ledger.revision;
  const matrix = latestRequirements(records);
  if (!matrix) return;
  requireUnique(
    matrix.rows.map((row) => row.id),
    "Requirement IDs",
  );
  const claims: string[][] = [];
  const ids = new Set(matrix.rows.flatMap((row) => row.evidence_ids));
  for (const row of matrix.rows)
    if (row.disposition !== "required" && !row.scope_reason)
      throw new Error(`Missing scope reason for ${row.id}.`);
  for (const check of records.checkpoints)
    if (
      check.requirement_version === matrix.record_revision &&
      check.ledger_revision === revision
    ) {
      for (const id of check.evidence_ids) ids.add(id);
      if (check.outcome === "passed" || check.measurements.length)
        claims.push(check.evidence_ids);
    }
  for (const question of records.unknowns)
    if (
      questionStatus(question, revision, matrix.record_revision) === "resolved"
    ) {
      const evidence = question.resolution?.evidence_ids ?? [];
      for (const id of evidence) ids.add(id);
      claims.push(evidence);
    }
  const grounded = await requireCurrentEvidence(root, [...ids], records, {
    signal,
    archive,
    grounded: false,
  });
  if (claims.some((claim) => !claim.some((id) => grounded.has(id))))
    throw new Error(
      "Each passing checkpoint, measurement and resolved question needs observed or derived REA evidence.",
    );
}

export const requirementOperations = [
  projectOperation(
    "build_requirement_ledger",
    "Record requirements with citations and acceptance checks, or preview or apply a prior matrix as a new version. Restore requires both expected revisions.",
    buildMatrixInput,
    false,
    buildMatrix,
  ),
  projectOperation(
    "evaluate_requirement_coverage",
    "Show requirement links and acceptance findings across the full matrix. Supply review with checks to require real passes and run additional project checks.",
    z.strictObject({
      ...selectionFields,
      ...pageFields,
      review: coverageRecipe.optional(),
    }),
    true,
    async (input, signal) => {
      const scope = await selectedProject(input, signal);
      const { records, ledger } = scope;
      const matrix = latestRequirements(records);
      await checkCoverageEvidence(scope, signal);
      const coverage =
        matrix?.rows.map((row) =>
          coverageOf(records, ledger, row, matrix.record_revision),
        ) ?? [];
      const counts: Record<string, number> = {};
      for (const row of coverage)
        counts[row.status] = (counts[row.status] ?? 0) + 1;
      const review =
        input.review &&
        runCoverageReview(
          input.review,
          {
            ledger,
            records,
            coverage,
            bundle_sha256: input.bundle_sha256 ?? null,
          },
          {
            phase: projectInvention(ledger).phase,
            unresolved: records.unknowns.filter(
              (question) =>
                questionStatus(
                  question,
                  ledger.revision,
                  matrix?.record_revision,
                ) !== "resolved",
            ).length,
          },
        );
      return {
        revision: ledger.revision,
        record_revision: records.record_revision,
        requirement_version: matrix?.record_revision ?? null,
        total: coverage.length,
        counts,
        findings: coverageFindings(counts),
        ...(review && { review }),
        requirements: coverage.slice(input.offset, input.offset + input.limit),
        limitation:
          "Coverage reflects recorded evidence. The coding harness decides whether the evidence establishes original product acceptance.",
      };
    },
  ),
  projectOperation(
    "find_changed_requirements",
    "Compare two saved requirement ledger versions and report changed obligations, citations and links.",
    z.strictObject({
      ...selectionFields,
      from_record_revision: projectRevision,
      to_record_revision: projectRevision.optional(),
    }),
    true,
    async (input, signal) => {
      const { records, ledger } = await selectedProject(input, signal);
      const from = matrixVersion(records, input.from_record_revision)!;
      const to = matrixVersion(records, input.to_record_revision) ?? from;
      const changes = compareRows(from.rows, to.rows);
      const before = mapById(from.rows);
      const after = mapById(to.rows);
      const fields = [
        "source",
        "obligation",
        "acceptance",
        "node_ids",
        "evidence_ids",
        "disposition",
        "scope_reason",
      ] as const;
      return {
        revision: ledger.revision,
        from_record_revision: from.record_revision,
        to_record_revision: to.record_revision,
        ...changes,
        changed_fields: changes.changed.map((id) => ({
          id,
          fields: fields.filter(
            (field) =>
              !isDeepStrictEqual(
                before.get(id)?.[field],
                after.get(id)?.[field],
              ),
          ),
        })),
      };
    },
  ),
  projectOperation(
    "record_acceptance_checkpoint",
    "Record a real, simulated or untested acceptance checkpoint and measured outcomes from the approved test environment.",
    z.strictObject({
      ...writeFields,
      expected_revision: projectRevision,
      checkpoint: checkpointDraft,
    }),
    false,
    ({ checkpoint, ...input }, signal) =>
      mutateProject(input, signal, async ({ root, ledger, records }) => {
        const matrix = latestRequirements(records);
        if (!matrix)
          throw new Error(
            "Record the original requirement matrix before adding an acceptance checkpoint.",
          );
        requireLinks(
          checkpoint.requirement_ids,
          mapById(matrix.rows),
          "requirement IDs",
        );
        requireUnique(checkpoint.requirement_ids, "Checkpoint requirement IDs");
        requireUnique(
          checkpoint.measurements.map(({ name, unit }) => `${name}/${unit}`),
          "Checkpoint measurements",
        );
        if (records.checkpoints.some((row) => row.id === checkpoint.id))
          throw new Error(
            `Checkpoint ${checkpoint.id} already exists. Use a new ID for a new observation.`,
          );
        if (
          (checkpoint.outcome === "passed" ||
            checkpoint.measurements.length > 0) &&
          checkpoint.evidence_ids.length === 0
        )
          throw new Error(
            "Passed checkpoints and measurements require authenticated REA evidence IDs for the executed workload.",
          );
        if (
          checkpoint.execution === "untested" &&
          (checkpoint.outcome !== "blocked" ||
            checkpoint.measurements.length > 0)
        )
          throw new Error(
            "An untested checkpoint must be blocked and cannot have measured observations.",
          );
        await requireCurrentEvidence(root, checkpoint.evidence_ids, records, {
          signal,
          grounded:
            checkpoint.outcome === "passed" ||
            checkpoint.measurements.length > 0,
        });
        const record = {
          ...checkpoint,
          ledger_revision: ledger.revision,
          requirement_version: matrix.record_revision,
          recorded_at: new Date().toISOString(),
        };
        records.checkpoints.push(record);
        return { checkpoint: record };
      }),
  ),
  projectOperation(
    "list_acceptance_checkpoints",
    "List revision-linked acceptance checkpoints stored in the selected project.",
    z.strictObject({ ...selectionFields, ...pageFields }),
    true,
    async (input, signal) => {
      const { records, ledger } = await selectedProject(input, signal);
      const checkpoints = records.checkpoints.slice(
        input.offset,
        input.offset + input.limit,
      );
      return {
        revision: ledger.revision,
        checkpoints,
        total: records.checkpoints.length,
      };
    },
  ),
] as const;
