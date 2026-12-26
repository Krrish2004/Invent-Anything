import {
  guidedWorkflowsInputSchema,
  guidedWorkflowsOutputSchema,
} from "./guidedWorkflowSchemas.js";
import type { ToolContract } from "./toolContractTypes.js";
import { toolContractMetadata } from "./toolEffects.js";

export const GUIDED_WORKFLOWS_OPERATION = "guided_workflows";

export const GUIDED_WORKFLOWS_TOOL_CONTRACT = {
  name: GUIDED_WORKFLOWS_OPERATION,
  ...toolContractMetadata(GUIDED_WORKFLOWS_OPERATION),
  kind: "application",
  description:
    "List IA's guided workflows or render one as prompt text. The coding host decides whether to follow the returned guidance.",
  inputSchema: guidedWorkflowsInputSchema,
  outputSchema: guidedWorkflowsOutputSchema,
  examples: [
    { title: "List the available guided workflows", input: { action: "list" } },
  ],
} as const satisfies ToolContract;
