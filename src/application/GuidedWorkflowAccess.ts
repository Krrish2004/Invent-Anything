import {
  guidedWorkflowsInputSchema,
  type GuidedWorkflowsResult,
} from "../contracts/guidedWorkflowSchemas.js";
import { GUIDED_WORKFLOWS_OPERATION } from "../contracts/guidedWorkflowToolContract.js";
import {
  PROMPT_CONTRACTS,
  type PromptContract,
  guidedPromptArgumentsSchema,
  guidedPromptInventory,
  renderGuidedPrompt,
} from "../contracts/promptContracts.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  analysisInputErrorFromIssues,
  projectInputIssues,
} from "../domain/inputIssueProjection.js";
import { err, ok, type Result } from "../domain/result.js";

/** List or render canonical guided prompts without starting a provider or workspace operation. */
export const accessGuidedWorkflows = (
  input: unknown,
  contracts: readonly PromptContract[] = PROMPT_CONTRACTS,
): Result<GuidedWorkflowsResult, AnalysisInputError> => {
  const parsed = guidedWorkflowsInputSchema.safeParse(input);
  if (!parsed.success)
    return err(
      analysisInputErrorFromIssues(
        GUIDED_WORKFLOWS_OPERATION,
        parsed.error.issues,
        input,
      ),
    );
  if (parsed.data.action === "list")
    return ok({ action: "list", workflows: guidedPromptInventory(contracts) });

  const id = parsed.data.workflow_id;
  const contract = contracts.find(({ name }) => name === id);
  if (contract === undefined)
    return err(
      new AnalysisInputError(
        GUIDED_WORKFLOWS_OPERATION,
        {
          userMessage: `Unknown workflow_id '${id}'. Use action=list to see the available identifiers.`,
        },
        [{ path: ["workflow_id"], reason: "invalid_value" }],
      ),
    );

  const checked = guidedPromptArgumentsSchema(contract).safeParse(
    parsed.data.arguments ?? {},
  );
  if (!checked.success) {
    const issues = projectInputIssues(
      checked.error.issues.map((issue) => ({
        ...issue,
        path: ["arguments", ...issue.path],
      })),
      input,
    );
    const missing = issues
      .filter(({ reason }) => reason === "missing_argument")
      .map(({ path }) => String(path.at(-1)));
    return err(
      new AnalysisInputError(
        GUIDED_WORKFLOWS_OPERATION,
        {
          userMessage:
            missing.length === 0
              ? "Correct the named guided workflow arguments and retry."
              : `Supply the required ${id} arguments ${missing.join(", ")}.`,
        },
        issues,
      ),
    );
  }

  return ok({
    action: "render",
    workflow_id: id,
    rendered_prompt: renderGuidedPrompt(contract, checked.data),
  });
};
