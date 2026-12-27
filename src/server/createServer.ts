import { registerToolCreator } from "./registerToolCreator.js";
import { registerGuidedWorkflowTool } from "./registerGuidedWorkflowTool.js";
import { registerTorrentTools } from "./registerTorrentTools.js";
import { parseMcpInputBudget } from "../config/mcpInputBudget.js";
import {
  parseMcpResponseBudget,
  MINIMUM_RESPONSE_BYTES,
} from "../config/mcpResponseBudget.js";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createInventionService } from "../composition/invention.js";
import {
  compactPresentationForMcpInputSchemaProfile,
  parseMcpInputSchemaProfile,
} from "../config/mcpInputSchemaProfile.js";
import { parseMcpOutputSchemaProfile } from "../config/mcpOutputSchemaProfile.js";
import {
  guidedPromptArgumentsSchema,
  renderGuidedPrompt,
} from "../contracts/promptContracts.js";
import { ENGINEERING_INSTRUCTIONS } from "../contracts/engineeringInstructions.js";
import {
  resolveIaMcpCatalog,
  scopedIaPrompts,
} from "../config/iaMcpCatalog.js";
import {
  iaPromptArgumentsSchema,
  registerIaProjectResources,
} from "./iaProjectResources.js";
import { registerEngineeringTools } from "./registerEngineeringTools.js";
import { PRODUCT_IDENTITY } from "../identity.js";
import { EvidenceMcpServer } from "./EvidenceMcpServer.js";
import { ToolResultDelivery } from "./ToolResultDelivery.js";
import { registerInventionTools } from "./registerInventionTools.js";

export const startServer = (): void => {
  const input = parseMcpInputSchemaProfile(
    process.env.IA_MCP_INPUT_SCHEMA_PROFILE,
  );
  if (!input.ok) throw input.error;
  const output = parseMcpOutputSchemaProfile(
    process.env.IA_MCP_OUTPUT_SCHEMA_PROFILE,
  );
  if (!output.ok) throw output.error;
  const budget = parseMcpInputBudget(process.env.IA_MCP_MAX_INPUT_ELEMENTS);
  if (!budget.ok) throw budget.error;
  const response = parseMcpResponseBudget(
    process.env.IA_MCP_MAX_RESPONSE_BYTES,
  );
  if (!response.ok) throw response.error;
  const catalog = resolveIaMcpCatalog(process.env);
  const prompts = scopedIaPrompts(catalog.families);
  const handle = serveStdio(
    async () => {
      const server = new EvidenceMcpServer(
        {
          name: PRODUCT_IDENTITY.mcpServerKey,
          version: PRODUCT_IDENTITY.packageVersion,
        },
        {
          maxToolInputElements: budget.value,
          toolsListPageBytes: catalog.pageBytes,
          capabilities: {
            tools: { listChanged: true },
            prompts: {},
            resources: {},
            completions: {},
          },
          instructions: ENGINEERING_INSTRUCTIONS,
        },
        undefined,
        new ToolResultDelivery(response.value ?? MINIMUM_RESPONSE_BYTES),
        compactPresentationForMcpInputSchemaProfile(input.value),
        output.value,
        undefined,
        catalog.families,
      );
      const service = createInventionService();
      registerInventionTools(server, service);
      registerGuidedWorkflowTool(server, prompts);
      registerEngineeringTools(server);
      registerTorrentTools(server);
      if (server.advertisesTool("tool_creator"))
        await registerToolCreator(server, service);
      registerIaProjectResources(server);
      for (const prompt of prompts) {
        server.registerCanonicalPrompt(
          prompt.name,
          {
            title: prompt.title,
            description: prompt.description,
            argsSchema: iaPromptArgumentsSchema(prompt),
          },
          (args) => ({
            description: prompt.description,
            messages: [
              {
                role: "user",
                content: {
                  type: "text",
                  text: renderGuidedPrompt(
                    prompt,
                    guidedPromptArgumentsSchema(prompt).parse(args),
                  ),
                },
              },
            ],
          }),
        );
      }
      if (catalog.profile === "hot-cold") server.enableProgressiveCatalog();
      return server;
    },
    {
      onerror: () => {
        process.stderr.write(
          "IA MCP transport error. Check the client connection and message format.\n",
        );
      },
    },
  );
  const close = () => {
    void handle.close().catch(() => {
      process.exitCode = 1;
    });
  };
  process.once("SIGTERM", close);
  process.once("SIGINT", close);
};
