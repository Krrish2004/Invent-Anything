import { ConfigurationError } from "../domain/configurationErrors.js";
import { positiveDecimalIntegerSchema } from "./positiveDecimalInteger.js";

export const IA_TOOL_FAMILIES = [
  "invention",
  "workflows",
  "tool-creator",
  "references",
  "engineering",
] as const;

export type IaToolFamily = (typeof IA_TOOL_FAMILIES)[number];
export const MCP_TOOLS_LIST_PAGE_BYTES_DEFAULT = 512 * 1024;
const PAGE_BYTES_SETTING = "IA_MCP_TOOLS_LIST_PAGE_BYTES";
const PAGE_BYTES_CONSTRAINT = `${PAGE_BYTES_SETTING} must be a positive decimal integer from 1024 to 8388608 bytes.`;
const familiesSetting = "IA_MCP_TOOL_FAMILIES";
const familiesConstraint = `${familiesSetting} must be a non-empty comma-separated subset of ${IA_TOOL_FAMILIES.join(", ")}.`;

export const resolveIaToolFamilies = (value: string | undefined) => {
  if (value === undefined) return undefined;
  const families = new Set(value.split(",").map((family) => family.trim()));
  if (
    [...families].some(
      (family) => !IA_TOOL_FAMILIES.some((allowed) => family === allowed),
    )
  )
    throw new ConfigurationError(familiesConstraint, {
      settings: [{ setting: familiesSetting, constraint: familiesConstraint }],
    });
  return families;
};

export const resolveIaToolsListPageBytes = (
  value: string | undefined,
): number => {
  if (value === undefined) return MCP_TOOLS_LIST_PAGE_BYTES_DEFAULT;
  const parsed = positiveDecimalIntegerSchema(
    1024,
    8 * 1024 * 1024,
    PAGE_BYTES_CONSTRAINT,
  ).safeParse(value);
  if (!parsed.success)
    throw new ConfigurationError(PAGE_BYTES_CONSTRAINT, {
      settings: [
        { setting: PAGE_BYTES_SETTING, constraint: PAGE_BYTES_CONSTRAINT },
      ],
    });
  return parsed.data;
};
