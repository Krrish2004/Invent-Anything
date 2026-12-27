import { z } from "zod";
import {
  engineeringOperations,
  executeEngineering,
} from "../application/EngineeringOperations.js";
import { projectOperationOutputs } from "../contracts/projectOperationOutputs.js";
import type { EvidenceMcpServer } from "./EvidenceMcpServer.js";

export const ENGINEERING_TOOLS = engineeringOperations;
const settingOrigin = z.enum(["environment", "user", "default"]);
const assignmentResult = z.looseObject({
  assignment_id: z.string(),
  workspace: z.string(),
  version: z.int(),
  epoch: z.int(),
  state: z.enum([
    "local_ready",
    "teacher_action_required",
    "effect_prepared",
    "effect_executing",
    "review_required",
    "takeover_required",
    "completed",
    "blocked",
    "cancelled",
  ]),
  controller: z.enum(["local", "teacher"]),
  tool: z.string(),
  canonical_operation: z.string(),
  attempt: z.int(),
  corrections_remaining: z.int(),
  outstanding: z.array(z.string()),
  learning: z.looseObject({
    trained: z.int(),
    threshold: z.int(),
    eligible: z.boolean(),
  }),
});
const outputs: Readonly<Record<string, z.ZodType>> = {
  ...projectOperationOutputs,
  specialist_assign: assignmentResult,
  specialist_step: assignmentResult,
  specialist_review: assignmentResult,
  specialist_status: assignmentResult,
  specialist_cancel: assignmentResult,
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
