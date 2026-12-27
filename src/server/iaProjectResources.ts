import {
  ResourceNotFoundError,
  ResourceTemplate,
  completable,
} from "@modelcontextprotocol/server";
import { join, resolve } from "node:path";
import { z } from "zod";
import { bundleOperations } from "../application/project/ProjectBundles.js";
import {
  checkExpected,
  latestRequirements,
  loadProjectLedger,
  loadProjectRecords,
  plainFile,
  projectRoot,
} from "../application/project/ProjectStore.js";
import {
  guidedPromptArgumentsSchema,
  type PromptContract,
} from "../contracts/promptContracts.js";
import { inventionArchitecture } from "../domain/invention/inventionArchitecture.js";
import { inventionNodeIdSchema } from "../domain/invention/inventionLedger.js";
import {
  inventionDetail,
  projectInvention,
} from "../domain/invention/inventionProjection.js";
import { inventionStatuses } from "../domain/invention/inventionStatus.js";
import {
  projectEvidenceId,
  projectRevision,
  projectWorkspace,
} from "../domain/invention/projectRecords.js";
import { toolIdSchema } from "../domain/invention/toolCreator.js";
import { ToolRegistry } from "../invention/ToolRegistry.js";
import {
  priorRequirements,
  toolDeclaration,
} from "../invention/ToolRequirements.js";
import type { EvidenceMcpServer } from "./EvidenceMcpServer.js";
import { currentMcpRequestSignal } from "./EvidenceMcpServerCore.js";

const scopeSuffix = "{?workspace,revision}";
const mimeType = "application/json";
export const IA_RESOURCE_TEMPLATES = [
  {
    name: "architecture",
    uri: "ia://project/architecture",
    description: "The current revision's architecture projection.",
  },
  {
    name: "requirements",
    uri: "ia://project/requirements",
    description: "The saved requirement matrix and its provenance.",
  },
  {
    name: "progress",
    uri: "ia://project/progress",
    description: "Ledger status, progress and the next recorded action.",
  },
  {
    name: "node",
    uri: "ia://node/{id}",
    description: "Details for an invention node.",
  },
  {
    name: "evidence",
    uri: "ia://evidence/{id}",
    description:
      "An authenticated REA Evidence record attached to this project.",
  },
  {
    name: "tool",
    uri: "ia://tools/{id}",
    description: "Qualification record for a declared Tool Creator tool.",
  },
  {
    name: "verification",
    uri: "ia://verification/latest",
    description:
      "The latest saved acceptance checkpoint for this ledger revision.",
  },
] as const;
type Resource = (typeof IA_RESOURCE_TEMPLATES)[number]["name"];

type Completion = "node" | "evidence" | "tool" | "artifact";
const toolIds = async (root: string) => {
  await plainFile(join(root, ".ia", "toolset.json"));
  await plainFile(join(root, ".ia", "tool-project.json"));
  const declared = await toolDeclaration(root);
  return [
    ...(await priorRequirements(root)),
    ...(declared === undefined ? [] : [declared.id, ...declared.depends_on]),
  ];
};

const loadScope = async (
  workspace: string,
  revision: number | undefined,
  signal: AbortSignal,
) => {
  const root = await projectRoot(workspace);
  const ledger = await loadProjectLedger(root);
  checkExpected(ledger.revision, revision);
  signal.throwIfAborted();
  return { root, ledger, signal };
};
type Scope = Awaited<ReturnType<typeof loadScope>>;

const evidenceReader = () => {
  const operation = bundleOperations.find(
    ({ name }) => name === "get_project_evidence",
  );
  if (operation === undefined)
    throw new Error("The project evidence operation is unavailable.");
  return operation;
};

const resourceValue = async (
  name: Resource,
  id: string | undefined,
  scope: Scope,
): Promise<unknown> => {
  const { root, ledger, signal } = scope;
  switch (name) {
    case "architecture":
      return {
        architecture: inventionArchitecture(ledger, inventionStatuses(ledger)),
      };
    case "progress":
      return projectInvention(ledger);
    case "node": {
      const detail = inventionDetail(
        ledger,
        inventionStatuses(ledger),
        inventionNodeIdSchema.parse(id),
      );
      if (!detail.ok) throw new Error(detail.error.message);
      return { node: detail.value };
    }
    case "evidence":
      return evidenceReader().run(
        {
          workspace: root,
          expected_revision: ledger.revision,
          evidence_id: projectEvidenceId.parse(id),
        },
        signal,
      );
    case "tool": {
      const tool = toolIdSchema.parse(id);
      if (!(await toolIds(root)).includes(tool))
        throw new Error("The tool is not declared for this workspace.");
      const { record } = await new ToolRegistry().admit(tool, signal);
      return { tool: record };
    }
    case "requirements": {
      const records = await loadProjectRecords(root, signal);
      return {
        record_revision: records.record_revision,
        requirements: latestRequirements(records) ?? null,
      };
    }
    case "verification": {
      const records = await loadProjectRecords(root, signal);
      const requirementVersion = latestRequirements(records)?.record_revision;
      return {
        record_revision: records.record_revision,
        checkpoint:
          records.checkpoints.findLast(
            (row) =>
              row.ledger_revision === ledger.revision &&
              row.requirement_version === requirementVersion,
          ) ?? null,
      };
    }
  }
};

const completeIds = async (
  kind: Completion,
  prefix: string,
  filled: Readonly<Record<string, string>> | undefined,
): Promise<string[]> => {
  const workspace = projectWorkspace.safeParse(filled?.["workspace"]);
  const revisionText = filled?.["revision"];
  const revision =
    revisionText === undefined ? undefined : parseRevision(revisionText);
  if (
    !workspace.success ||
    (revisionText !== undefined && revision === undefined)
  )
    return [];
  const signal = currentMcpRequestSignal() ?? new AbortController().signal;
  try {
    const scope = await loadScope(workspace.data, revision, signal);
    const candidates = await completionCandidates(kind, scope);
    signal.throwIfAborted();
    const normalized = prefix.toLowerCase();
    return [...new Set(candidates)]
      .filter((id) => id.toLowerCase().startsWith(normalized))
      .sort();
  } catch {
    return [];
  }
};

const completionCandidates = async (
  kind: Completion,
  { root, ledger, signal }: Scope,
): Promise<string[]> => {
  switch (kind) {
    case "node":
      return Object.keys(ledger.nodes);
    case "evidence":
      return (await loadProjectRecords(root, signal)).attachments.flatMap(
        ({ evidence_ids }) => evidence_ids,
      );
    case "tool":
      return toolIds(root);
    case "artifact":
      return Object.values(ledger.nodes).flatMap(({ build }) =>
        build === null
          ? []
          : [...build.files, ...build.test_files].map(({ path }) =>
              resolve(root, path),
            ),
      );
  }
};

const parseRevision = (value: string | null) => {
  if (value === null || !/^[1-9]\d*$/u.test(value)) return undefined;
  const parsed = projectRevision.safeParse(Number(value));
  return parsed.success ? parsed.data : undefined;
};

const resourceIdCompletion = (name: Resource): Completion | undefined =>
  name === "node" || name === "tool" || name === "evidence" ? name : undefined;

export const registerIaProjectResources = (server: EvidenceMcpServer): void => {
  for (const { name, uri, description } of IA_RESOURCE_TEMPLATES) {
    const kind = resourceIdCompletion(name);
    server.registerResource(
      name,
      new ResourceTemplate(uri + scopeSuffix, {
        list: undefined,
        ...(kind === undefined
          ? {}
          : {
              complete: {
                id: (value, context) =>
                  completeIds(kind, value, context?.arguments),
              },
            }),
      }),
      {
        description: `${description} Supply an absolute workspace and its exact ledger revision.`,
        mimeType,
      },
      async (requested, { id }, context) => {
        const parameters = requested.searchParams;
        const workspace = projectWorkspace.safeParse(
          parameters.get("workspace"),
        );
        const revision = parseRevision(parameters.get("revision"));
        if (
          !workspace.success ||
          revision === undefined ||
          [...parameters.keys()].length !== 2 ||
          requested.hash !== "" ||
          requested.username !== "" ||
          requested.password !== ""
        )
          throw new ResourceNotFoundError(
            requested.href,
            "Supply an explicit absolute workspace and exact ledger revision.",
          );
        try {
          const scope = await loadScope(
            workspace.data,
            revision,
            context.mcpReq.signal,
          );
          const value = await resourceValue(
            name,
            Array.isArray(id) ? undefined : id,
            scope,
          );
          scope.signal.throwIfAborted();
          const text = JSON.stringify({
            workspace: scope.root,
            revision,
            value,
          });
          const result = {
            contents: [{ uri: requested.href, mimeType, text }],
          };
          if (
            Buffer.byteLength(JSON.stringify(result)) >
            server.delivery.resultBudgetBytes
          )
            throw new Error(
              "The resource exceeds the response budget. Use the corresponding MCP tool with a narrower view or raise IA_MCP_MAX_RESPONSE_BYTES.",
            );
          return result;
        } catch (cause) {
          context.mcpReq.signal.throwIfAborted();
          throw new ResourceNotFoundError(
            requested.href,
            cause instanceof Error
              ? cause.message
              : "The scoped project resource is unavailable.",
          );
        }
      },
    );
  }
};

const promptCompletionKinds: Readonly<Record<string, Completion>> = {
  node_id: "node",
  evidence_id: "evidence",
  tool_id: "tool",
  artifact_path: "artifact",
};

export const iaPromptArgumentsSchema = (prompt: PromptContract) => {
  const { shape } = guidedPromptArgumentsSchema(prompt);
  return z.strictObject(
    Object.fromEntries(
      Object.entries(shape).map(([name, argument]) => {
        const kind = promptCompletionKinds[name];
        if (kind === undefined) return [name, argument];
        const schema = completable(argument.nonoptional(), (value, context) =>
          completeIds(kind, value, context?.arguments),
        );
        return [
          name,
          prompt.arguments[name]?.required ? schema : schema.optional(),
        ];
      }),
    ),
  );
};
