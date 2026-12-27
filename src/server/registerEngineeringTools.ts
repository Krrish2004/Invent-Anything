import { z } from "zod";
import {
  engineeringOperations,
  executeEngineering,
} from "../application/EngineeringOperations.js";
import { projectOperationOutputs } from "../contracts/projectOperationOutputs.js";
import type { EvidenceMcpServer } from "./EvidenceMcpServer.js";

export const ENGINEERING_TOOLS = engineeringOperations;
const settingOrigin = z.enum(["environment", "user", "default"]);
const outputs: Readonly<Record<string, z.ZodType>> = {
  ...projectOperationOutputs,
  inspect_engineering_settings: z.looseObject({
    path: z.string(),
    settings: z.array(
      z.looseObject({
        name: z.string(),
        effective: z.string(),
        origin: settingOrigin,
        next_start: z.string(),
        next_origin: settingOrigin,
        stored: z.string().nullable(),
        default: z.string(),
        restart_required: z.boolean(),
      }),
    ),
    project: z
      .looseObject({
        path: z.string(),
        configured_fields: z.array(z.string()),
        edit_with: z.literal("configure_invention"),
      })
      .optional(),
  }),
  update_engineering_settings: z.looseObject({
    path: z.string(),
    changed: z.array(z.string()),
    previous: z.record(z.string(), z.string()),
    next: z.record(z.string(), z.string()),
    preview: z.boolean(),
    written: z.boolean(),
    backup: z.string().nullable().optional(),
    restart_required: z.boolean().optional(),
  }),
  search_guidance: z.looseObject({
    revision: z.string(),
    total: z.int(),
    sections: z.array(
      z.looseObject({
        locator: z.string(),
        document: z.string(),
        title: z.string(),
        excerpt: z.string(),
        score: z.int(),
      }),
    ),
    next_cursor: z.string().optional(),
  }),
  read_guidance_section: z.looseObject({
    revision: z.string(),
    locator: z.string(),
    document: z.string(),
    title: z.string(),
    text: z.string(),
    next_cursor: z.string().optional(),
  }),
};
export function registerEngineeringTools(server: EvidenceMcpServer) {
  for (const operation of ENGINEERING_TOOLS) {
    const { name, description, inputSchema, readOnly } = operation;
    const outputSchema = Object.hasOwn(outputs, name)
      ? outputs[name]
      : undefined;
    if (outputSchema === undefined)
      throw new Error(`Missing engineering output schema for ${name}.`);
    server.registerTool(
      name,
      {
        description,
        inputSchema,
        outputSchema,
        annotations: {
          readOnlyHint: readOnly,
          openWorldHint: false,
          ...(readOnly ? { destructiveHint: false } : {}),
        },
      },
      async (input, context) =>
        server.delivery.toCallToolResult(
          await executeEngineering(operation, input, context.mcpReq.signal),
          { name, kind: "application", returnsTargetContent: true },
        ),
    );
  }
}
