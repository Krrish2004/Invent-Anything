import {
  publishedToolResult,
  toolCreatorResult,
} from "../contracts/engineeringOutputs.js";
import { jsonValueSchema } from "../domain/jsonValue.js";
import { ok, err } from "../domain/result.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { z } from "zod";
import type { InventionService } from "../application/invention/InventionService.js";
import {
  toolCreatorInputSchema,
  toolInputSchema,
  type ToolRecord,
} from "../domain/invention/toolCreator.js";
import { ToolCreator } from "../invention/ToolCreator.js";
import type { EvidenceMcpServer } from "./EvidenceMcpServer.js";

export const registerToolCreator = async (
  server: EvidenceMcpServer,
  service: InventionService,
) => {
  const creator = new ToolCreator(service);
  const reply = async (
    name: string,
    run: () => Promise<Record<string, unknown>>,
  ) => {
    const contract = {
      name,
      kind: "application" as const,
      returnsTargetContent: true,
    };
    try {
      return server.delivery.toCallToolResult(
        ok(jsonValueSchema.parse(await run())),
        contract,
      );
    } catch (cause) {
      const failure =
        cause instanceof AnalysisInputError
          ? cause
          : new AnalysisInputError(name, {
              userMessage:
                cause instanceof Error
                  ? cause.message
                  : "Tool operation failed.",
            });
      return server.delivery.toCallToolResult(err(failure), contract);
    }
  };
  const registered = new Set<string>();
  const expose = (record: ToolRecord) => {
    if (registered.has(record.id)) return;
    server.registerTool(
      "ia_" + record.id,
      {
        title: record.id,
        outputSchema: publishedToolResult,
        description:
          record.description +
          " Runs installed local code. Supply UTF-8 stdin as input and apply:true.",
        inputSchema: z.strictObject({
          input: toolInputSchema,
          apply: z.literal(true),
        }),
      },
      ({ input }, context) =>
        reply("ia_" + record.id, () =>
          creator.registry.run(record.id, input, context.mcpReq.signal),
        ),
    );
    registered.add(record.id);
  };
  server.registerTool(
    "tool_creator",
    {
      title: "Tool Creator",
      outputSchema: toolCreatorResult,
      description:
        "List reusable IA tools, plan or create missing tool projects after architecture review, publish verified Rust or JavaScript implementations, or run a tool. Use automate with automation settings to discover from architecture, research with REA, build, benchmark, retry and publish a toolset. Preview first. Apply requires explicit trust_generated_code because native execution is unsandboxed. Manual actions: list, plan, create, publish, run. Supply plan for plan/create, publish for publication, id and input for run. Only apply trusted local code. REA evidence, verified source digest, expected outputs and limits are required to publish.",
      inputSchema: toolCreatorInputSchema,
    },
    (input, context) =>
      reply("tool_creator", async () => {
        const result = await creator.execute(
          input,
          context.mcpReq.signal,
          expose,
        );
        if ("installed" in result && result.installed) expose(result.installed);
        return result;
      }),
  );
  const problems: string[] = [];
  for (const record of await creator.registry.list(problems)) expose(record);
  for (const problem of problems) process.stderr.write(problem + "\n");
};
