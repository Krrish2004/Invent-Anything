import { createHash, randomUUID } from "node:crypto";
import {
  link,
  lstat,
  mkdir,
  readFile,
  realpath,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readImmutableEvidenceBundle } from "../application/EvidenceBundleFiles.js";
import type { InventionService } from "../application/invention/InventionService.js";
import { messageOf } from "../application/invention/InventionRunStart.js";
import {
  INVENTION_NODE_LOC_LIMIT,
  type InventionDecision,
  type InventionKnowledge,
} from "../domain/invention/inventionLedger.js";
import { WorkspaceQueue } from "../application/invention/InventionServiceSupport.js";
import type { AnalysisError } from "../domain/analysisErrorBase.js";
import type { Result } from "../domain/result.js";
import { InventionLedgerFile } from "./InventionLedgerFile.js";
import { toolDeclaration } from "./ToolRequirements.js";

export interface ToolDesign {
  readonly how_it_works: string;
  readonly interface: string;
  readonly approach: string;
  readonly test_plan: string;
  readonly reference: string;
  readonly evidence_bundle: string;
  readonly evidence_id: string;
}

export interface ToolTrial extends ToolDesign {
  readonly language: "rust" | "javascript";
  readonly source: string;
  readonly cases: readonly {
    readonly input: string;
    readonly expected: unknown;
  }[];
}

type Decision = Extract<InventionDecision, { readonly kind: "buildable" }>;
const NODE = "1";
const OPERATION = "tool_creator";
const QUEUE = new WorkspaceQueue();
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const sourceName = (language: ToolTrial["language"]) =>
  language === "rust" ? "tool.rs" : "tool.mjs";
const managedSource = /^trials\/(?:draft|[a-f0-9]{64})\/tool\.(?:rs|mjs)$/u;
const codeOf = (cause: unknown) => (cause as NodeJS.ErrnoException).code;

const requireOk = <T>(result: Result<T, AnalysisError>): T => {
  if (!result.ok)
    throw new Error(messageOf(result.error), { cause: result.error });
  return result.value;
};

/** Walk only ordinary directories. Never follow a link under the resolved workspace. */
const directories = async (
  root: string,
  parts: readonly string[],
  create = false,
) => {
  let current = root;
  for (const part of parts) {
    current = join(current, part);
    if (create) {
      await mkdir(current).catch((cause: unknown) => {
        if (codeOf(cause) !== "EEXIST") throw cause;
      });
    }
    if (!(await lstat(current)).isDirectory())
      throw new Error(
        `Tool trial requires an ordinary directory at ${current}.`,
      );
  }
  return current;
};

/** Install complete bytes atomically without replacing an existing workspace file. */
const keepFile = async (directory: string, name: string, bytes: string) => {
  const path = join(directory, name);
  const temporary = join(directory, `.trial-${randomUUID()}`);
  await writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
  try {
    await link(temporary, path);
  } catch (cause: unknown) {
    if (codeOf(cause) !== "EEXIST") throw cause;
    const existing = await lstat(path);
    if (
      !existing.isFile() ||
      existing.size !== Buffer.byteLength(bytes) ||
      !(await readFile(path)).equals(Buffer.from(bytes))
    )
      throw new Error(
        `Conflicting tool trial file at ${path}. Preserve or move it before retrying.`,
      );
  } finally {
    await unlink(temporary);
  }
};

const loadProject = async (workspace: string) => {
  await directories(workspace, [".ia"]);
  const file = new InventionLedgerFile();
  const ledger = requireOk(await file.read(workspace, OPERATION));
  const tool = await toolDeclaration(workspace);
  if (!tool || !ledger?.architecture_first || ledger.name !== tool.id)
    throw new Error(
      "Create the dedicated architecture-first child project with tool_creator before submitting a trial.",
    );
  const node = ledger.nodes[NODE];
  if (!node || Object.keys(ledger.nodes).length !== 1)
    throw new Error(
      "The tool trial needs a dedicated child with a single root node.",
    );
  const decision = node.decision;
  if (
    decision !== null &&
    (decision.kind !== "buildable" ||
      decision.files?.length !== 1 ||
      !managedSource.test(decision.files[0]!))
  )
    throw new Error(
      "This child's existing decision does not belong to a generated tool trial. Use a fresh tool project.",
    );
  return { ledger, node, tool };
};

const designDecision = (
  design: ToolDesign,
  source: string,
  test?: string,
): Decision => ({
  kind: "buildable",
  interface: design.interface,
  approach: design.approach,
  test_plan: design.test_plan,
  estimated_loc: INVENTION_NODE_LOC_LIMIT,
  depends_on: [],
  files: [source],
  ...(test !== undefined && {
    test_command: [process.execPath, "--test", test],
  }),
});

const sameDesign = (one: Decision, other: Decision) =>
  one.interface === other.interface &&
  one.approach === other.approach &&
  one.test_plan === other.test_plan;

const requireGroundedEvidence = async (
  design: ToolDesign,
  signal?: AbortSignal,
) => {
  const bundle = requireOk(
    await readImmutableEvidenceBundle(
      design.evidence_bundle,
      signal,
      undefined,
      OPERATION,
    ),
  );
  const found = bundle.records.find(
    (entry) => entry.evidence_id === design.evidence_id,
  );
  if (found === undefined)
    throw new Error(
      `Evidence ${design.evidence_id} is not in bundle ${design.evidence_bundle}.`,
    );
  if (found.confidence === "inferred")
    throw new Error(
      `Evidence ${design.evidence_id} is inferred. Supply observed or derived REA evidence for the tool mechanism.`,
    );
};

/** Keep decisions attached to the exact ledger revision inspected and save Markdown before source. */
const saveDesign = async (
  service: InventionService,
  project: Awaited<ReturnType<typeof loadProject>>,
  request: {
    readonly workspace: string;
    readonly design: ToolDesign;
    readonly decision: Decision;
    readonly draft: boolean;
  },
  signal?: AbortSignal,
) => {
  const { workspace, design } = request;
  const { tool, node, ledger } = project;
  const before = node.decision;
  await requireGroundedEvidence(design, signal);
  const knowledge: InventionKnowledge = {
    what_it_is: `Standalone ${tool.language} tool ${tool.id}`,
    what_it_does: tool.description,
    how_it_works: design.how_it_works,
    sources: [
      {
        basis: "derived",
        reference: design.reference,
        evidence_id: design.evidence_id,
      },
    ],
  };
  const knowledgeChanged = !isDeepStrictEqual(node.knowledge, knowledge);
  const decision =
    request.draft &&
    !knowledgeChanged &&
    before?.kind === "buildable" &&
    sameDesign(before, request.decision)
      ? before
      : request.decision;
  const scope = { workspace, node_id: NODE };
  let revision = ledger.revision;
  signal?.throwIfAborted();
  if (knowledgeChanged) {
    const recorded = requireOk(
      await service.recordKnowledge({
        ...scope,
        ...knowledge,
        expected_revision: revision,
        evidence_bundle: design.evidence_bundle,
      }),
    );
    revision = recorded.revision;
  }
  if (!isDeepStrictEqual(before, decision)) {
    if (before !== null) {
      const reopened = requireOk(
        await service.decide({
          ...scope,
          expected_revision: revision,
          decision: { kind: "reopen" },
        }),
      );
      revision = reopened.revision;
    }
    signal?.throwIfAborted();
    const planned = requireOk(
      await service.decide({ ...scope, expected_revision: revision, decision }),
    );
    revision = planned.revision;
  }
  const inspected = requireOk(
    await service.inspect({ workspace, view: "architecture" }),
  );
  if (inspected.revision !== revision || !inspected.architecture?.ready)
    throw new Error(
      "The tool design changed or is incomplete. Inspect the current child architecture and retry.",
    );
  const directory = await directories(
    workspace,
    ["docs", "architecture"],
    true,
  );
  signal?.throwIfAborted();
  await keepFile(directory, `${revision}.md`, inspected.architecture.markdown);
  return {
    revision,
    architecture_file: `docs/architecture/${revision}.md`,
    architecture: inspected.architecture.markdown,
  };
};

/** Record the REA-grounded design before asking a coding agent for implementation bytes. */
export const prepareToolDesign = async (
  service: InventionService,
  workspace: string,
  design: ToolDesign,
  signal?: AbortSignal,
) => {
  const root = await realpath(workspace);
  return QUEUE.run(root, async () => {
    const project = await loadProject(root);
    const decision = designDecision(
      design,
      `trials/draft/${sourceName(project.tool.language)}`,
    );
    return saveDesign(
      service,
      project,
      { workspace: root, design, decision, draft: true },
      signal,
    );
  });
};

const casesJson = (cases: ToolTrial["cases"]): string => {
  if (!cases.length || cases.length > 64)
    throw new Error("Supply between 1 and 64 tool acceptance cases.");
  return JSON.stringify(
    cases.map(({ input, expected }, index) => {
      if (input.length > 65_536 || /[\uD800-\uDFFF]/u.test(input))
        throw new Error(
          `Case ${index + 1} requires UTF-8 input up to 65,536 characters.`,
        );
      const encoded = JSON.stringify(expected);
      if (
        encoded === undefined ||
        !isDeepStrictEqual(JSON.parse(encoded), expected)
      )
        throw new Error(`Case ${index + 1} requires an expected JSON value.`);
      return { input, expected };
    }),
  );
};

/** Independent runnable test file. IA supervises the Node test command and its child processes. */
const acceptanceTest = (language: ToolTrial["language"], cases: string) =>
  `
import { deepStrictEqual, equal } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cases = JSON.parse(${JSON.stringify(cases)});
const cwd = fileURLToPath(new URL(".", import.meta.url));
const systemKeys = ["SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR"];
const compilerKeys = [...systemKeys, "PATH", "HOME", "USERPROFILE", "CARGO_HOME", "RUSTUP_HOME"];
const env = (keys) => Object.fromEntries(keys.flatMap((key) => process.env[key] === undefined ? [] : [[key, process.env[key]]]));
function run(command, args, options) {
  const out = spawnSync(command, args, { cwd, maxBuffer: 1048576, ...options });
  if (out.error) throw out.error;
  equal(out.status, 0, out.stderr.toString("utf8").slice(-1000));
  return new TextDecoder("utf-8", { fatal: true }).decode(out.stdout);
}

test("standalone tool produces the expected JSON", () => {
  const rust = ${language === "rust"};
  const scratch = rust ? mkdtempSync(join(tmpdir(), "ia-tool-trial-")) : undefined;
  try {
    const executable = rust ? join(scratch, process.platform === "win32" ? "tool.exe" : "tool") : process.execPath;
    if (rust) run("rustc", ["--edition=2021", "-O", "-o", executable, "tool.rs"], { env: env(compilerKeys), timeout: 60000 });
    for (const [index, { input, expected }] of cases.entries()) {
      const output = run(executable, rust ? [] : ["--", "tool.mjs"], { env: env(systemKeys), input, timeout: 10000 });
      deepStrictEqual(JSON.parse(output), expected, "Output differed in case " + (index + 1));
    }
  } finally {
    if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
  }
});
`.trimStart();

/** Submit the generated standalone source and acceptance harness through the child ledger. */
export const submitToolTrial = async (
  service: InventionService,
  workspace: string,
  trial: ToolTrial,
  signal?: AbortSignal,
): Promise<{ source: string; source_sha256: string }> => {
  signal?.throwIfAborted();
  const root = await realpath(workspace);
  const name = sourceName(trial.language);
  if (
    !trial.source.trim() ||
    Buffer.byteLength(trial.source) > 4 * 1024 * 1024 ||
    /[\uD800-\uDFFF]/u.test(trial.source)
  )
    throw new Error(
      "Supply a nonempty standalone UTF-8 tool source up to 4 MiB.",
    );
  const testBytes = acceptanceTest(trial.language, casesJson(trial.cases));
  const sourceDigest = sha(trial.source);
  const testDigest = sha(testBytes);
  const id = sha(`${sourceDigest}${testDigest}`);
  const source = `trials/${id}/${name}`;
  const test = `trials/${id}/acceptance.test.mjs`;
  return QUEUE.run(root, async () => {
    const project = await loadProject(root);
    if (trial.language !== project.tool.language)
      throw new Error(
        `The tool child declares ${project.tool.language}. Submit a matching trial.`,
      );
    const decision = designDecision(trial, source, test);
    const design = await saveDesign(
      service,
      project,
      { workspace: root, design: trial, decision, draft: false },
      signal,
    );
    const directory = await directories(root, ["trials", id], true);
    signal?.throwIfAborted();
    await keepFile(directory, "acceptance.test.mjs", testBytes);
    await keepFile(directory, name, trial.source);
    const build = project.node.build;
    const reuse =
      design.revision === project.ledger.revision &&
      build?.passed &&
      build.files.some(
        (record) => record.path === source && record.sha256 === sourceDigest,
      ) &&
      build.test_files.some(
        (record) => record.path === test && record.sha256 === testDigest,
      ) &&
      isDeepStrictEqual(build.test_command, decision.test_command);
    let revision = design.revision;
    signal?.throwIfAborted();
    if (!reuse) {
      const submitted = requireOk(
        await service.submitBuild(
          {
            workspace: root,
            node_id: NODE,
            expected_revision: revision,
            files: [source],
            test_files: [test],
            test_command: decision.test_command,
            timeout_ms: 65_000 + trial.cases.length * 10_000,
          },
          signal,
        ),
      );
      if (!submitted.build?.passed)
        throw new Error(
          `Tool acceptance tests failed. ${submitted.build?.output_tail ?? "Inspect the recorded child build."}`,
        );
      revision = submitted.revision;
    }
    const verified = requireOk(
      await service.verify({ workspace: root }, signal),
    );
    if (
      verified.revision !== revision ||
      verified.phase !== "complete" ||
      !verified.verification?.ok
    )
      throw new Error(
        `The current tool trial did not verify. ${verified.verification?.problems.join(" ") ?? "Inspect the child workspace."}`,
      );
    return { source, source_sha256: sourceDigest };
  });
};
