import {
  claimInventionNodeInputSchema,
  gatherInventionKnowledgeInputSchema,
  publishInventionInputSchema,
  searchInventionCatalogInputSchema,
} from "../../domain/invention/inventionAgentRequests.js";
import {
  decideInventionNodeInputSchema,
  inspectInventionInputSchema,
  proposeInventionTreeInputSchema,
  recordInventionKnowledgeInputSchema,
  startInventionInputSchema,
  submitInventionBuildInputSchema,
} from "../../domain/invention/inventionRequests.js";
import {
  adoptInventionInputSchema,
  configureInventionInputSchema,
  tidyInventionTreeInputSchema,
} from "../../domain/invention/inventionMaintenanceRequests.js";
import { hardenInventionInputSchema } from "../../domain/invention/inventionHardenRequests.js";
import { repairInventionInputSchema } from "../../domain/invention/inventionRepairRequests.js";
import {
  inventionCatalogSearchResultSchema,
  inventionConfigureResultSchema,
  inventionResultSchema,
} from "../../domain/invention/inventionResults.js";
import type { ToolContract } from "../toolContractTypes.js";
import { toolContractMetadata } from "../toolEffects.js";
import {
  SUBMIT_INVENTION_BUILD_TEXT,
  INSPECT_INVENTION_TEXT,
} from "./inventionBuildToolTexts.js";
import {
  CLAIM_INVENTION_NODE_TEXT,
  GATHER_INVENTION_KNOWLEDGE_TEXT,
  PUBLISH_INVENTION_TO_CATALOG_TEXT,
  SEARCH_INVENTION_CATALOG_TEXT,
} from "./inventionAgentToolTexts.js";
import {
  CONFIGURE_INVENTION_TEXT,
  TIDY_INVENTION_TREE_TEXT,
} from "./inventionConfigureToolTexts.js";
import { PLAN_INVENTION_TEXT } from "./inventionPlanToolText.js";
import { planInventionInputSchema } from "../../domain/invention/inventionPlanRequests.js";
import { DISPATCH_INVENTION_TEXT } from "./inventionDispatchToolText.js";
import { dispatchInventionInputSchema } from "../../domain/invention/inventionDispatchRequests.js";
import { ADOPT_INVENTION_TEXT } from "./inventionAdoptToolText.js";
import { HARDEN_INVENTION_TEXT } from "./inventionHardenToolText.js";
import { REPAIR_INVENTION_TEXT } from "./inventionRepairToolText.js";
import { MAINTENANCE_INVENTION_TOOL_CONTRACTS } from "./inventionToolContractsMaintenance.js";
import {
  DECIDE_INVENTION_NODE_TEXT,
  RECORD_INVENTION_KNOWLEDGE_TEXT,
  START_INVENTION_TEXT,
} from "./inventionDecompositionToolTexts.js";
import { PROPOSE_INVENTION_TREE_TEXT } from "./inventionProposalToolText.js";

/** Invention workflow tools in registration order. */
export const INVENTION_TOOL_CONTRACTS = [
  {
    name: "start_invention",
    ...toolContractMetadata("start_invention"),
    kind: "application",
    description: START_INVENTION_TEXT.description,
    inputSchema: startInventionInputSchema,
    outputSchema: inventionResultSchema,
    examples: START_INVENTION_TEXT.examples,
  },
  {
    name: "propose_invention_tree",
    ...toolContractMetadata("propose_invention_tree"),
    kind: "application",
    description: PROPOSE_INVENTION_TREE_TEXT.description,
    inputSchema: proposeInventionTreeInputSchema,
    outputSchema: inventionResultSchema,
    examples: PROPOSE_INVENTION_TREE_TEXT.examples,
  },
  {
    name: "record_invention_knowledge",
    ...toolContractMetadata("record_invention_knowledge"),
    kind: "application",
    description: RECORD_INVENTION_KNOWLEDGE_TEXT.description,
    inputSchema: recordInventionKnowledgeInputSchema,
    outputSchema: inventionResultSchema,
    examples: RECORD_INVENTION_KNOWLEDGE_TEXT.examples,
  },
  {
    name: "decide_invention_node",
    ...toolContractMetadata("decide_invention_node"),
    kind: "application",
    description: DECIDE_INVENTION_NODE_TEXT.description,
    inputSchema: decideInventionNodeInputSchema,
    outputSchema: inventionResultSchema,
    examples: DECIDE_INVENTION_NODE_TEXT.examples,
  },
  {
    name: "submit_invention_build",
    ...toolContractMetadata("submit_invention_build"),
    kind: "application",
    description: SUBMIT_INVENTION_BUILD_TEXT.description,
    inputSchema: submitInventionBuildInputSchema,
    outputSchema: inventionResultSchema,
    examples: SUBMIT_INVENTION_BUILD_TEXT.examples,
  },
  {
    name: "inspect_invention",
    ...toolContractMetadata("inspect_invention"),
    kind: "application",
    description: INSPECT_INVENTION_TEXT.description,
    inputSchema: inspectInventionInputSchema,
    outputSchema: inventionResultSchema,
    examples: INSPECT_INVENTION_TEXT.examples,
  },
  {
    name: "gather_invention_knowledge",
    ...toolContractMetadata("gather_invention_knowledge"),
    kind: "application",
    description: GATHER_INVENTION_KNOWLEDGE_TEXT.description,
    inputSchema: gatherInventionKnowledgeInputSchema,
    outputSchema: inventionResultSchema,
    examples: GATHER_INVENTION_KNOWLEDGE_TEXT.examples,
  },
  {
    name: "claim_invention_node",
    ...toolContractMetadata("claim_invention_node"),
    kind: "application",
    description: CLAIM_INVENTION_NODE_TEXT.description,
    inputSchema: claimInventionNodeInputSchema,
    outputSchema: inventionResultSchema,
    examples: CLAIM_INVENTION_NODE_TEXT.examples,
  },
  {
    name: "publish_invention_to_catalog",
    ...toolContractMetadata("publish_invention_to_catalog"),
    kind: "application",
    description: PUBLISH_INVENTION_TO_CATALOG_TEXT.description,
    inputSchema: publishInventionInputSchema,
    outputSchema: inventionResultSchema,
    examples: PUBLISH_INVENTION_TO_CATALOG_TEXT.examples,
  },
  {
    name: "search_invention_catalog",
    ...toolContractMetadata("search_invention_catalog"),
    kind: "application",
    description: SEARCH_INVENTION_CATALOG_TEXT.description,
    inputSchema: searchInventionCatalogInputSchema,
    outputSchema: inventionCatalogSearchResultSchema,
    examples: SEARCH_INVENTION_CATALOG_TEXT.examples,
  },
  ...MAINTENANCE_INVENTION_TOOL_CONTRACTS,
  {
    name: "adopt_invention",
    ...toolContractMetadata("adopt_invention"),
    kind: "application",
    description: ADOPT_INVENTION_TEXT.description,
    inputSchema: adoptInventionInputSchema,
    outputSchema: inventionResultSchema,
    examples: ADOPT_INVENTION_TEXT.examples,
  },
  {
    name: "configure_invention",
    ...toolContractMetadata("configure_invention"),
    kind: "application",
    description: CONFIGURE_INVENTION_TEXT.description,
    inputSchema: configureInventionInputSchema,
    outputSchema: inventionConfigureResultSchema,
    examples: CONFIGURE_INVENTION_TEXT.examples,
  },
  {
    name: "tidy_invention_tree",
    ...toolContractMetadata("tidy_invention_tree"),
    kind: "application",
    description: TIDY_INVENTION_TREE_TEXT.description,
    inputSchema: tidyInventionTreeInputSchema,
    outputSchema: inventionResultSchema,
    examples: TIDY_INVENTION_TREE_TEXT.examples,
  },
  {
    name: "dispatch_invention",
    ...toolContractMetadata("dispatch_invention"),
    kind: "application",
    description: DISPATCH_INVENTION_TEXT.description,
    inputSchema: dispatchInventionInputSchema,
    outputSchema: inventionResultSchema,
    examples: DISPATCH_INVENTION_TEXT.examples,
  },
  {
    name: "plan_invention",
    ...toolContractMetadata("plan_invention"),
    kind: "application",
    description: PLAN_INVENTION_TEXT.description,
    inputSchema: planInventionInputSchema,
    outputSchema: inventionResultSchema,
    examples: PLAN_INVENTION_TEXT.examples,
  },
  {
    name: "harden_invention",
    ...toolContractMetadata("harden_invention"),
    kind: "application",
    description: HARDEN_INVENTION_TEXT.description,
    inputSchema: hardenInventionInputSchema,
    outputSchema: inventionResultSchema,
    examples: HARDEN_INVENTION_TEXT.examples,
  },
  {
    name: "repair_invention",
    ...toolContractMetadata("repair_invention"),
    kind: "application",
    description: REPAIR_INVENTION_TEXT.description,
    inputSchema: repairInventionInputSchema,
    outputSchema: inventionResultSchema,
    examples: REPAIR_INVENTION_TEXT.examples,
  },
] as const satisfies readonly ToolContract[];
