import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import { z } from "zod";
import { digestCanonicalValue } from "../../domain/canonicalDigest.js";
import {
  authenticateResearchEvidence,
  type ProjectEvidenceBundle,
} from "../ResearchEvidence.js";
import { replayInventionEvents } from "../../domain/invention/inventionEvents.js";
import { inventionLedgerProblems } from "../../domain/invention/inventionModel.js";
import { inventionArchitecture } from "../../domain/invention/inventionArchitecture.js";
import { inventionText } from "../../domain/invention/inventionLedger.js";
import { openDefects } from "../../domain/invention/inventionDefects.js";
import {
  attachment,
  portableProject,
  portableProjectData,
  projectDigest,
  projectEvidenceId,
  projectRevision,
  projectWorkspace,
  type PortableProject,
  type ProjectRecords,
} from "../../domain/invention/projectRecords.js";
import { readInventionEvents } from "../../invention/InventionEventLog.js";
import {
  inventionDefectsPath,
  readDefectRows,
} from "../../invention/InventionDefectStore.js";
import { ToolRegistry } from "../../invention/ToolRegistry.js";
import {
  priorRequirements,
  toolDeclaration,
} from "../../invention/ToolRequirements.js";
import {
  checkExpected,
  loadProjectLedger,
  loadProjectRecords,
  lockedProject,
  OPERATION,
  plainFile,
  projectArchivePath,
  projectEvidencePath,
  projectOperation,
  projectRoot,
  projectValue,
  publishProjectJson,
  readProjectJson,
  readReaBundle,
  requireLinks,
  requireUnique,
  saveProjectRecords,
} from "./ProjectStore.js";

const evidenceIdSet = (bundle: ProjectEvidenceBundle) =>
  new Set(bundle.records.map(({ evidence_id }) => evidence_id));
export const attachedEvidenceIds = (records: ProjectRecords) =>
  new Set(records.attachments.flatMap(({ evidence_ids }) => evidence_ids));

const validatedReplay = (project: PortableProject["project"]) => {
  const [problem] = inventionLedgerProblems(project.ledger);
  if (problem !== undefined)
    throw new Error(`Unsound ledger in project bundle: ${problem}`);
  if (project.events.length === 0) return "absent" as const;
  const replay = replayInventionEvents(project.events);
  if (!replay.ok || !isDeepStrictEqual(replay.value, project.ledger))
    throw new Error(
      "Project bundle events do not replay to the supplied ledger. Verify the source project before importing or exporting it.",
    );
  return "matched" as const;
};

const authenticateProject = async (
  raw: unknown,
  path: string,
  signal: AbortSignal,
): Promise<PortableProject> => {
  const envelope = portableProject.parse(raw);
  const { project } = envelope;
  if (digestCanonicalValue(project) !== envelope.bundle_sha256)
    throw new Error("Project bundle SHA-256 does not match its contents.");
  validatedReplay(project);
  requireUnique(
    project.evidence.map(({ sha256 }) => sha256),
    "Project bundle evidence digests",
  );
  const evidence = new Map<string, ProjectEvidenceBundle>();
  for (const entry of project.evidence) {
    const checked = projectValue(
      await authenticateResearchEvidence(entry.bundle, path, {
        operation: OPERATION,
        signal,
      }),
    );
    if (digestCanonicalValue(checked) !== entry.sha256)
      throw new Error(`Evidence bundle ${entry.sha256} has changed.`);
    entry.bundle = checked;
    evidence.set(entry.sha256, checked);
  }
  for (const link of project.records.attachments) {
    const bundle = evidence.get(link.bundle_sha256);
    if (!bundle)
      throw new Error(
        `Referenced evidence bundle ${link.bundle_sha256} is absent.`,
      );
    const actual = evidenceIdSet(bundle);
    requireUnique(link.evidence_ids, "Attached evidence IDs");
    requireLinks(link.evidence_ids, actual, "attached evidence IDs");
    if (actual.size !== link.evidence_ids.length)
      throw new Error(`Evidence list for ${link.bundle_sha256} is incomplete.`);
  }
  return envelope;
};

export const loadProjectArchive = async (
  root: string,
  id: string,
  signal: AbortSignal,
) => {
  const path = await projectArchivePath(root, id);
  const raw = await readProjectJson(path, signal);
  if (raw === undefined)
    throw new Error(
      `Project bundle ${id} is not imported into this workspace.`,
    );
  const archive = await authenticateProject(raw, path, signal);
  if (archive.bundle_sha256 !== id)
    throw new Error(`Archived project bundle does not match ${id}.`);
  return archive;
};

const toolFacts = async (root: string, signal: AbortSignal) => {
  await plainFile(join(root, ".ia", "toolset.json"));
  await plainFile(join(root, ".ia", "tool-project.json"));
  const ids = new Set([
    ...(await priorRequirements(root)),
    ...((await toolDeclaration(root))?.depends_on ?? []),
  ]);
  const registry = new ToolRegistry();
  const tools: PortableProject["project"]["tools"] = [];
  for (const id of ids) {
    signal.throwIfAborted();
    try {
      const { record } = await registry.admit(id, signal);
      tools.push({
        id,
        status: "admitted",
        artifact_sha256: record.artifact_sha256,
        source_sha256: record.source_sha256,
      });
    } catch (cause) {
      signal.throwIfAborted();
      tools.push({
        id,
        status: "unavailable",
        reason: String(cause).slice(0, 4000),
      });
    }
  }
  return tools;
};

const archivedEvidence = async (
  root: string,
  sha256: string,
  signal: AbortSignal,
) => {
  const bundle = await readReaBundle(
    await projectEvidencePath(root, sha256),
    signal,
  );
  if (digestCanonicalValue(bundle) !== sha256)
    throw new Error(
      `Stored REA evidence bundle ${sha256} has changed. Reattach the original exported bundle.`,
    );
  return bundle;
};

/** Audit links before recording acceptance or a resolution. Use the retained REA bytes. */
export const requireCurrentEvidence = async (
  root: string,
  ids: readonly string[],
  records: ProjectRecords,
  options: {
    signal: AbortSignal;
    grounded: boolean;
    archive?: PortableProject | undefined;
  },
) => {
  requireLinks(ids, attachedEvidenceIds(records), "attached evidence IDs");
  const byId = new Map<string, string>();
  for (const link of records.attachments)
    for (const id of link.evidence_ids)
      if (!byId.has(id)) byId.set(id, link.bundle_sha256);
  const bundles = new Map<string, ProjectEvidenceBundle>(
    options.archive?.project.evidence.map(
      ({ sha256, bundle }) => [sha256, bundle] as const,
    ),
  );
  const grounded = new Set<string>();
  for (const id of ids) {
    const sha256 = byId.get(id)!;
    const bundle =
      bundles.get(sha256) ??
      (await archivedEvidence(root, sha256, options.signal));
    bundles.set(sha256, bundle);
    const found = bundle.records.find((record) => record.evidence_id === id);
    if (found === undefined)
      throw new Error(`The attachment for ${id} cannot be verified.`);
    if (found.confidence !== "inferred") grounded.add(id);
  }
  if (options.grounded && !grounded.size)
    throw new Error(
      "Supply observed or derived REA evidence for this assessment.",
    );
  return grounded;
};

const archiveLiveProject = async (
  root: string,
  signal: AbortSignal,
  expected: number | undefined,
) => {
  const ledger = await loadProjectLedger(root);
  checkExpected(ledger.revision, expected);
  const records = await loadProjectRecords(root, signal);
  await plainFile(join(root, ".ia", "events.jsonl"));
  const events = projectValue(await readInventionEvents(root, OPERATION));
  const evidence: PortableProject["project"]["evidence"] = [];
  for (const sha256 of new Set(
    records.attachments.map((link) => link.bundle_sha256),
  ))
    evidence.push({
      sha256,
      bundle: await archivedEvidence(root, sha256, signal),
    });
  await plainFile(inventionDefectsPath(root));
  const defects = projectValue(await readDefectRows(root, OPERATION));
  if (defects.skipped.length > 0)
    throw new Error(
      "Reconcile unreadable defect rows before exporting the project bundle.",
    );
  const project = portableProjectData.parse({
    format: "ia.project-bundle",
    version: 1,
    ledger,
    architecture: inventionArchitecture(ledger),
    events,
    records,
    evidence,
    open_defects: openDefects(defects.rows),
    tools: await toolFacts(root, signal),
  });
  checkExpected((await loadProjectLedger(root)).revision, ledger.revision);
  checkExpected(
    (await loadProjectRecords(root, signal)).record_revision,
    records.record_revision,
    "project records",
  );
  return authenticateProject(
    {
      project,
      bundle_sha256: digestCanonicalValue(project),
    },
    root,
    signal,
  );
};

const archiveSummary = ({ bundle_sha256, project }: PortableProject) => ({
  bundle_sha256,
  project_name: project.ledger.name,
  revision: project.ledger.revision,
  record_revision: project.records.record_revision,
  replay: project.events.length ? "matched" : "absent",
  evidence_bundles: project.evidence.length,
  requirements: project.records.requirement_versions.at(-1)?.rows.length ?? 0,
  checkpoints: project.records.checkpoints.length,
});

export const bundleOperations = [
  projectOperation(
    "attach_project_evidence",
    "Authenticate and retain a local REA evidence bundle with its source reference.",
    z.strictObject({
      workspace: projectWorkspace,
      bundle: projectWorkspace,
      reference: inventionText(4000),
    }),
    false,
    async ({ workspace, bundle: source, reference }, signal) => {
      const root = await projectRoot(workspace);
      await loadProjectLedger(root);
      const bundle = await readReaBundle(source, signal);
      const digest = digestCanonicalValue(bundle);
      const link = attachment.parse({
        bundle_sha256: digest,
        source_location: source,
        reference,
        evidence_ids: [...evidenceIdSet(bundle)],
      });
      return lockedProject(root, signal, async () => {
        const records = await loadProjectRecords(root, signal);
        await publishProjectJson(
          await projectEvidencePath(root, digest, true),
          bundle,
          signal,
        );
        if (records.attachments.some((value) => isDeepStrictEqual(value, link)))
          return { attachment: link, record_revision: records.record_revision };
        records.attachments.push(link);
        return {
          attachment: link,
          record_revision: await saveProjectRecords(root, records, signal),
        };
      });
    },
  ),
  projectOperation(
    "export_project_bundle",
    "Preview or write a portable project snapshot with authenticated REA evidence, recorded builds and event history.",
    z.strictObject({
      workspace: projectWorkspace,
      destination: projectWorkspace,
      expected_revision: projectRevision.optional(),
      apply: z.boolean().default(false),
    }),
    false,
    async ({ workspace, destination, expected_revision, apply }, signal) => {
      const root = await projectRoot(workspace);
      const archive = await archiveLiveProject(root, signal, expected_revision);
      if (apply) await publishProjectJson(destination, archive, signal);
      return { ...archiveSummary(archive), destination, applied: apply };
    },
  ),
  projectOperation(
    "import_project_bundle",
    "Verify a portable IA bundle and optionally retain it for browsing and comparisons without replacing the live ledger.",
    z.strictObject({
      workspace: projectWorkspace,
      source: projectWorkspace,
      expected_sha256: projectDigest.optional(),
      apply: z.boolean().default(false),
    }),
    false,
    async ({ workspace, source, expected_sha256, apply }, signal) => {
      const root = await projectRoot(workspace);
      const raw = await readProjectJson(source, signal);
      if (raw === undefined)
        throw new Error(`Project bundle does not exist: ${source}.`);
      const archive = await authenticateProject(raw, source, signal);
      if (
        expected_sha256 !== undefined &&
        archive.bundle_sha256 !== expected_sha256
      )
        throw new Error(
          "The project bundle differs from the expected SHA-256.",
        );
      if (apply)
        await lockedProject(root, signal, async () =>
          publishProjectJson(
            await projectArchivePath(root, archive.bundle_sha256, true),
            archive,
            signal,
          ),
        );
      return { ...archiveSummary(archive), applied: apply };
    },
  ),
  projectOperation(
    "get_project_evidence",
    "Retrieve an authenticated REA Evidence record and its project source associations by ID.",
    z.strictObject({
      workspace: projectWorkspace,
      evidence_id: projectEvidenceId,
      bundle_sha256: projectDigest.optional(),
      expected_revision: projectRevision.optional(),
    }),
    true,
    async (
      { workspace, evidence_id, bundle_sha256, expected_revision },
      signal,
    ) => {
      const root = await projectRoot(workspace);
      const archive =
        bundle_sha256 === undefined
          ? undefined
          : await loadProjectArchive(root, bundle_sha256, signal);
      if (expected_revision !== undefined)
        checkExpected(
          (archive?.project.ledger ?? (await loadProjectLedger(root))).revision,
          expected_revision,
        );
      const records =
        archive?.project.records ?? (await loadProjectRecords(root, signal));
      const sources = records.attachments.filter((link) =>
        link.evidence_ids.includes(evidence_id),
      );
      const first = sources[0];
      if (!first)
        throw new Error(
          `Evidence ${evidence_id} is not attached to the selected project. Attach the exported REA bundle and retry.`,
        );
      const bundle =
        archive === undefined
          ? await archivedEvidence(root, first.bundle_sha256, signal)
          : archive.project.evidence.find(
              (value) => value.sha256 === first.bundle_sha256,
            )?.bundle;
      const evidence = bundle?.records.find(
        (value) => value.evidence_id === evidence_id,
      );
      if (evidence === undefined)
        throw new Error(
          `The attachment for ${evidence_id} cannot be verified.`,
        );
      return { evidence, sources };
    },
  ),
] as const;

export const selectedProject = async (
  input: {
    workspace: string;
    bundle_sha256?: string | undefined;
    expected_revision?: number | undefined;
  },
  signal: AbortSignal,
) => {
  const root = await projectRoot(input.workspace);
  const archive =
    input.bundle_sha256 === undefined
      ? undefined
      : await loadProjectArchive(root, input.bundle_sha256, signal);
  const ledger = archive?.project.ledger ?? (await loadProjectLedger(root));
  checkExpected(ledger.revision, input.expected_revision);
  const records =
    archive?.project.records ?? (await loadProjectRecords(root, signal));
  return { root, ledger, records, archive };
};
