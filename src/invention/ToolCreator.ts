import { automateTools } from "./ToolAutomation.js";
import {
  declareProjectTools,
  declareTool,
  toolDeclaration,
  missingTools,
} from "./ToolRequirements.js";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, realpath, stat } from "node:fs/promises";
import { join, resolve, relative, isAbsolute } from "node:path";
import type { InventionService } from "../application/invention/InventionService.js";
import { checkKnowledgeEvidence } from "../application/invention/InventionEvidenceCheck.js";
import { architectureReadiness } from "../domain/invention/inventionArchitecture.js";
import { orderedTools } from "../domain/invention/toolPlan.js";
import type {
  ToolCreatorInput,
  ToolRecord,
  ToolPlan,
} from "../domain/invention/toolCreator.js";
import { InventionLedgerFile } from "./InventionLedgerFile.js";
import { ToolRegistry, type Qualification } from "./ToolRegistry.js";

const load = async (workspace: string) => {
  const read = await new InventionLedgerFile().read(workspace, "tool_creator");
  if (!read.ok) throw read.error;
  return read.value;
};

const designed = async (workspace: string) => {
  const ledger = await load(workspace);
  if (!ledger?.architecture_first)
    throw new Error(
      "Start an architecture-first project with start_invention and architecture_first: true.",
    );
  const state = architectureReadiness(ledger);
  if (!state.ready)
    throw new Error(
      `Complete the architecture first. Node ${state.next.node_id}: ${state.next.reason}`,
    );
  return ledger;
};

// Never follow an existing link while creating an IA-owned child project.
const checkDirectories = async (workspace: string, parts: string[]) => {
  let current = workspace;
  for (const part of parts) {
    current = join(current, part);
    try {
      if (!(await lstat(current)).isDirectory())
        throw new Error(
          "Tool project requires an ordinary directory: " + current,
        );
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "ENOENT") return;
      throw cause;
    }
  }
};

const childGoal = (tool: ToolPlan["tools"][number]) =>
  [
    tool.description,
    `Study with REA: ${tool.reference}`,
    `Implement a standalone ${tool.language} tool. Input: UTF-8 stdin. Output: one JSON value. Compare behavior and resource use with the original.`,
    `Prerequisites: ${JSON.stringify(tool.depends_on)}`,
  ].join("\n");

/** The host designs child projects through the same IA tools as the parent. */
export class ToolCreator {
  constructor(
    private readonly service: InventionService,
    readonly registry = new ToolRegistry(),
  ) {}

  async execute(
    request: ToolCreatorInput,
    signal?: AbortSignal,
    expose?: (record: ToolRecord) => void,
  ) {
    const { action, apply, plan, publish, id, input } = request;
    if (action === "automate") {
      const config = request.automation;
      if (!config)
        throw new Error(
          "Supply automation with workspace, agent and references.",
        );
      await checkDirectories(config.workspace, [".ia"]);
      const ledger = await designed(config.workspace);
      if (!apply)
        return {
          preview: true,
          revision: ledger.revision,
          agent: config.agent.command[0],
          references: config.references.map((r) => r.id),
          max_tools: config.max_tools,
          attempts: config.attempts,
          warning:
            "Execution runs trusted agent, references and generated native code with local privileges.",
        };
      if (!config.trust_generated_code)
        throw new Error(
          "Approval to run generated code requires automation.trust_generated_code: true.",
        );
      return automateTools(
        config,
        ledger,
        {
          service: this.service,
          registry: this.registry,
          ...(expose ? { expose } : {}),
          prepare: async (plan) => {
            if ((await designed(plan.workspace)).revision !== ledger.revision)
              throw new Error("Parent architecture changed during discovery.");
            return this.prepare(plan, true, signal);
          },
          publish: (input, qualify) => this.publish(input, signal, qualify),
        },
        signal,
      );
    }
    if (action === "list") {
      const problems: string[] = [];
      const tools = await this.registry.list(problems);
      return { tools, ...(problems.length ? { problems } : {}) };
    }
    if (action === "plan" || action === "create") {
      if (!plan) throw new Error("Supply plan.workspace and plan.tools.");
      return this.prepare(plan, action === "create" && apply, signal);
    }
    if (!apply)
      throw new Error(
        "Explicit apply: true is required to run trusted local code.",
      );
    if (action === "run") {
      if (id === undefined || input === undefined)
        throw new Error("Supply id and input.");
      return this.registry.run(id, input, signal);
    }
    if (!publish) throw new Error("Supply the reviewed publish specification.");
    return { installed: await this.publish(publish, signal) };
  }

  private async prepare(plan: ToolPlan, apply: boolean, signal?: AbortSignal) {
    await checkDirectories(plan.workspace, [".ia", "tools"]);
    const parent = await designed(plan.workspace);
    const installed = await this.registry.list([]);
    const missing = orderedTools(plan, installed);
    const projects = missing.map((tool) => ({
      id: tool.id,
      language: tool.language,
      depends_on: tool.depends_on,
      goal: childGoal(tool),
      workspace: join(plan.workspace, ".ia", "tools", tool.id),
    }));
    for (const project of projects) {
      if (project.goal.length > 4000)
        throw new Error(
          `Shorten the description or reference for ${project.id} to fit the IA goal.`,
        );
      await checkDirectories(plan.workspace, [
        ".ia",
        "tools",
        project.id,
        ".ia",
      ]);
      const previous = await load(project.workspace);
      if (
        previous !== null &&
        (!previous.architecture_first ||
          previous.name !== project.id ||
          previous.nodes["1"]?.goal !== project.goal)
      )
        throw new Error(
          `Existing tool workspace has a different contract: ${project.workspace}`,
        );
    }
    if (apply) await declareProjectTools(plan);
    if (apply)
      for (const project of projects) {
        signal?.throwIfAborted();
        await mkdir(project.workspace, { recursive: true });
        if ((await load(project.workspace)) === null) {
          const started = await this.service.start({
            workspace: project.workspace,
            name: project.id,
            goal: project.goal,
            architecture_first: true,
          });
          if (!started.ok) throw started.error;
        }
        await declareTool(
          project.workspace,
          missing.find((tool) => tool.id === project.id)!,
        );
      }
    return {
      parent_revision: parent.revision,
      applied: apply,
      projects,
      reuse: installed.filter((item) =>
        plan.tools.some(
          (tool) => tool.id === item.id || tool.depends_on.includes(item.id),
        ),
      ),
      next: projects.length
        ? "Research each missing tool in order using REA. Save its architecture, implement and verify the tool, then publish."
        : "Review installed tool contracts before building the parent.",
    };
  }

  private async publish(
    p: NonNullable<ToolCreatorInput["publish"]>,
    signal?: AbortSignal,
    qualify?: Qualification,
  ) {
    const ledger = await designed(p.workspace);
    const tool = await toolDeclaration(p.workspace);
    if (
      !tool ||
      tool.id !== p.id ||
      tool.description !== p.description ||
      tool.language !== p.language ||
      ledger.nodes["1"]?.goal !== childGoal(tool)
    )
      throw new Error(
        "Use the tool_creator child workspace and its declared id, description and language.",
      );
    const missing = await missingTools(p.workspace, this.registry);
    if (missing.length)
      throw new Error(
        "Publish missing dependencies first: " + missing.join(", "),
      );
    if (ledger.name !== p.id)
      throw new Error("The tool ID must match the verified project name.");
    const verified = await this.service.verify(
      { workspace: p.workspace },
      signal,
    );
    if (!verified.ok) throw verified.error;
    const result = verified.value;
    if (
      result.revision !== ledger.revision ||
      result.phase !== "complete" ||
      !result.verification?.ok
    )
      throw new Error(
        "Finish and verify the current tool revision before publishing.",
      );
    const root = await realpath(p.workspace);
    const path = await realpath(resolve(root, p.source));
    if (
      isAbsolute(p.source) ||
      relative(root, path).replaceAll("\\", "/") !== p.source
    )
      throw new Error("Use a canonical workspace-relative source path.");
    const owner = Object.values(ledger.nodes).find(
      (node) =>
        node.build?.passed &&
        node.build.files.some(
          (f) => f.path === p.source && f.sha256 === p.source_sha256,
        ),
    );
    if (!owner)
      throw new Error("The source and digest must belong to a passing build.");
    const sources = Object.values(ledger.nodes)
      .flatMap((n) => n.knowledge?.sources ?? [])
      .filter((s) => s.basis !== "inferred" && s.evidence_id !== undefined);
    if (!sources.length)
      throw new Error(
        "Export REA evidence for the tool mechanism before publishing.",
      );
    const checked = await checkKnowledgeEvidence({
      sources,
      evidence_bundle: p.evidence_bundle,
    });
    if (!checked.ok) throw checked.error;
    const info = await stat(path);
    if (!info.isFile() || info.size > 4 * 1024 * 1024)
      throw new Error("Supply a regular standalone source file up to 4 MiB.");
    const source = await readFile(path);
    if (createHash("sha256").update(source).digest("hex") !== p.source_sha256)
      throw new Error("Source changed after approval.");
    const {
      id,
      language,
      description,
      max_bytes,
      max_ms,
      source_sha256,
      cases,
    } = p;
    return this.registry.install(
      {
        id,
        language,
        description,
        max_bytes,
        max_ms,
        source_sha256,
        cases,
        evidence_ids: [...new Set(sources.map((s) => s.evidence_id!))],
      },
      source,
      signal,
      qualify,
    );
  }
}
