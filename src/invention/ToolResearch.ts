import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { relative, join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { randomUUID } from "node:crypto";
import { checkReference } from "./ToolBenchmark.js";
import type {
  Automation,
  Reference,
} from "../domain/invention/toolAutomation.js";
import { readImmutableEvidenceBundle } from "../application/EvidenceBundleFiles.js";

/** Use a separate REA session so exporting evidence never touches the host's investigation. */
async function analyze(
  config: Automation,
  ref: Reference,
  directory: string,
  signal?: AbortSignal,
) {
  const research = ref.research;
  if (research.kind === "bundle") return research;
  const modulePath = relative(research.input_path, ref.path).replaceAll(
    "\\",
    "/",
  );
  if (
    ref.language !== "javascript" ||
    modulePath.startsWith("../") ||
    !modulePath ||
    (research.source_paths && !research.source_paths.includes(modulePath))
  )
    throw new Error(
      "REA must examine the pinned JavaScript entry in the selected application.",
    );
  // Windows cannot spawn the managed batch launcher directly over stdio.
  const [requested, ...args] = config.rea_command ?? ["rea", "mcp"];
  const paired =
    process.platform === "win32" &&
    config.rea_command === undefined &&
    existsSync(new URL("../../../.ia-release", import.meta.url));
  const command = paired ? process.execPath : requested;
  if (paired)
    args.unshift(
      fileURLToPath(new URL("../../../rea/scripts/rea.mjs", import.meta.url)),
    );
  const client = new Client({ name: "ia-tool-research", version: "1" });
  const transport = new StdioClientTransport({ command: command!, args });
  const options = { timeout: 120000, ...(signal ? { signal } : {}) };
  const evidence_bundle = join(
    directory,
    ref.id + "-" + randomUUID() + ".json",
  );
  try {
    await client.connect(transport, options);
    const result = await client.callTool(
      {
        name: "analyze_javascript_application",
        arguments: {
          input_path: research.input_path,
          ...(research.source_paths
            ? { source_paths: research.source_paths }
            : {}),
          detail: "summary",
        },
      },
      options,
    );
    if (result.isError)
      throw new Error(
        "REA could not analyze " +
          research.input_path +
          ": " +
          JSON.stringify(result.content).slice(0, 800),
      );
    const exported = await client.callTool(
      { name: "export_evidence_bundle", arguments: { path: evidence_bundle } },
      options,
    );
    if (exported.isError)
      throw new Error(
        "REA could not export the analysis to " + evidence_bundle,
      );
    return { evidence_bundle, evidence_id: undefined };
  } finally {
    await client.close();
  }
}

export async function researchTool(
  config: Automation,
  ref: Reference,
  directory: string,
  signal?: AbortSignal,
) {
  await checkReference(ref, signal);
  const { evidence_bundle, evidence_id } = await analyze(
    config,
    ref,
    directory,
    signal,
  );
  const result = await readImmutableEvidenceBundle(
    evidence_bundle,
    signal,
    undefined,
    "tool_creator",
  );
  if (!result.ok) throw result.error;
  const record = result.value.records.find((r) =>
    evidence_id
      ? r.evidence_id === evidence_id
      : r.operation === "analyze_javascript_application",
  );
  if (!record) throw new Error("No matching REA record for " + ref.id);
  if (record.confidence === "inferred")
    throw new Error("An inferred record cannot ground a tool design.");
  const graph = z
    .object({ graph: z.object({ nodes: z.array(z.unknown()) }) })
    .safeParse(record.normalized_result);
  const identity = z.object({
    identity: z.object({ artifact_sha256: z.literal(ref.sha256) }),
  });
  const matched =
    record.subject?.digest?.sha256 === ref.sha256 ||
    (record.operation === "analyze_javascript_application" &&
      graph.success &&
      graph.data.graph.nodes.some((n) => identity.safeParse(n).success));
  const relationship =
    ref.research.kind === "bundle" ? ref.research.relationship : undefined;
  if (!matched && !relationship)
    throw new Error(
      "The selected REA evidence does not identify the pinned reference. Supply matching evidence or an explicit analogue relationship.",
    );
  const citation = matched
    ? ref.path + " (SHA-256 " + ref.sha256 + ")"
    : "Analogue " +
      (record.subject?.local_path ?? record.evidence_id) +
      "; relationship supplied by caller: " +
      relationship;
  const serialized = JSON.stringify(record.normalized_result);
  return {
    evidence_bundle,
    evidence_id: record.evidence_id,
    operation: record.operation,
    citation,
    matched,
    subject: record.subject,
    limitations: record.limitations,
    findings: serialized.slice(0, 32000),
    truncated: serialized.length > 32000,
  };
}
