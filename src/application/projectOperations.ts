import { bundleOperations } from "./project/ProjectBundles.js";
import { navigationOperations } from "./project/ProjectNavigation.js";
import { requirementOperations } from "./project/ProjectRequirements.js";
import { unknownOperations } from "./project/ProjectUnknowns.js";

export const projectOperations = [
  ...bundleOperations,
  ...navigationOperations,
  ...requirementOperations,
  ...unknownOperations,
] as const;
