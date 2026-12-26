import {
  extendInventionTreeInputSchema,
  reverifyInventionInputSchema,
  verifyInventionInputSchema,
} from "../../domain/invention/inventionMaintenanceRequests.js";
import { inventionResultSchema } from "../../domain/invention/inventionResults.js";
import { surveyInventionTestsInputSchema } from "../../domain/invention/inventionSurveyRequests.js";
import type { ToolContract } from "../toolContractTypes.js";
import { toolContractMetadata } from "../toolEffects.js";
import {
  EXTEND_INVENTION_TREE_TEXT,
  REVERIFY_INVENTION_TEXT,
  SURVEY_INVENTION_TESTS_TEXT,
  VERIFY_INVENTION_TEXT,
} from "./inventionMaintenanceToolTexts.js";

export const MAINTENANCE_INVENTION_TOOL_CONTRACTS = [
  {
    name: "extend_invention_tree",
    ...toolContractMetadata("extend_invention_tree"),
    kind: "application",
    description: EXTEND_INVENTION_TREE_TEXT.description,
    inputSchema: extendInventionTreeInputSchema,
    outputSchema: inventionResultSchema,
    examples: EXTEND_INVENTION_TREE_TEXT.examples,
  },
  {
    name: "reverify_invention",
    ...toolContractMetadata("reverify_invention"),
    kind: "application",
    description: REVERIFY_INVENTION_TEXT.description,
    inputSchema: reverifyInventionInputSchema,
    outputSchema: inventionResultSchema,
    examples: REVERIFY_INVENTION_TEXT.examples,
  },
  {
    name: "survey_invention_tests",
    ...toolContractMetadata("survey_invention_tests"),
    kind: "application",
    description: SURVEY_INVENTION_TESTS_TEXT.description,
    inputSchema: surveyInventionTestsInputSchema,
    outputSchema: inventionResultSchema,
    examples: SURVEY_INVENTION_TESTS_TEXT.examples,
  },
  {
    name: "verify_invention",
    ...toolContractMetadata("verify_invention"),
    kind: "application",
    description: VERIFY_INVENTION_TEXT.description,
    inputSchema: verifyInventionInputSchema,
    outputSchema: inventionResultSchema,
    examples: VERIFY_INVENTION_TEXT.examples,
  },
] as const satisfies readonly ToolContract[];
