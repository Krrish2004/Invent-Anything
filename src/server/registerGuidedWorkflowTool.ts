import type { PromptContract } from "../contracts/promptContracts.js";
import { accessGuidedWorkflows } from "../application/GuidedWorkflowAccess.js";
import { GUIDED_WORKFLOWS_TOOL_CONTRACT } from "../contracts/guidedWorkflowToolContract.js";
import type { EvidenceMcpServer } from "./EvidenceMcpServer.js";
import { applicationToolRegistrationOptions } from "./toolRegistrationOptions.js";

export const registerGuidedWorkflowTool = (
  server: EvidenceMcpServer,
  prompts?: readonly PromptContract[],
): void => {
  const contract = GUIDED_WORKFLOWS_TOOL_CONTRACT;
  server.registerTool(
    contract.name,
    applicationToolRegistrationOptions(contract),
    async (input) =>
      server.delivery.toCallToolResult(
        accessGuidedWorkflows(input, prompts),
        contract,
      ),
  );
};
