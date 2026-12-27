import { engineeringOperations } from "../application/EngineeringOperations.js";
import {
  resolveIaToolFamilies,
  resolveIaToolsListPageBytes,
  type IaToolFamily,
} from "./iaMcpDiscoverySettings.js";
import { INVENTION_TOOL_CONTRACTS } from "../contracts/invention/inventionToolContracts.js";
import {
  PROMPT_CONTRACTS,
  type PromptContract,
} from "../contracts/promptContracts.js";
import { parseMcpToolCatalogProfile } from "./mcpToolCatalogProfile.js";
import { resolveMcpStartupBudgets } from "./mcpStartupBudgets.js";

const engineeringNames = new Set<string>(
  engineeringOperations.map(({ name }) => name),
);
const inventionNames = new Set<string>(
  INVENTION_TOOL_CONTRACTS.map(({ name }) => name),
);

export const iaToolFamily = (name: string): IaToolFamily | undefined => {
  if (name === "guided_workflows") return "workflows";
  if (name === "tool_creator" || name.startsWith("ia_")) return "tool-creator";
  if (name === "torrent_find" || name === "torrent_download")
    return "references";
  if (inventionNames.has(name)) return "invention";
  if (engineeringNames.has(name)) return "engineering";
  return undefined;
};

export const allowsIaTool = (
  selection: ReadonlySet<string> | undefined,
  name: string,
): boolean => {
  const family = iaToolFamily(name);
  return (
    selection === undefined || (family !== undefined && selection.has(family))
  );
};

export const scopedIaPrompts = (
  selection: ReadonlySet<string> | undefined,
): readonly PromptContract[] =>
  selection === undefined
    ? PROMPT_CONTRACTS
    : PROMPT_CONTRACTS.flatMap((prompt: PromptContract) => {
        const steps = prompt.steps.filter((step) =>
          step.tools.every((name) => allowsIaTool(selection, name)),
        );
        return prompt.steps.some(
          (step) => step.availability !== "optional" && !steps.includes(step),
        )
          ? []
          : [{ ...prompt, steps }];
      });

export const resolveIaMcpCatalog = (
  environment: Readonly<Record<string, string | undefined>>,
) => {
  const profile = parseMcpToolCatalogProfile(
    environment["IA_MCP_TOOL_CATALOG_PROFILE"],
  );
  if (!profile.ok) throw profile.error;
  const families = resolveIaToolFamilies(environment["IA_MCP_TOOL_FAMILIES"]);
  const pageBytes = resolveIaToolsListPageBytes(
    environment["IA_MCP_TOOLS_LIST_PAGE_BYTES"],
  );
  return {
    profile: profile.value ?? "full",
    families,
    pageBytes,
    budgets: resolveMcpStartupBudgets(environment),
  } as const;
};
