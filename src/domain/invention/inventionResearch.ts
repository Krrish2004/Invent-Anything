import type { InventionNode } from "./inventionLedger.js";

/** Evidence membership is checked when knowledge is recorded. A citation alone cannot prove fit. */
export const missingResearch = (node: InventionNode): string | undefined => {
  const { knowledge, decision } = node;
  if (knowledge === null)
    return "Identify the module's responsibilities and study an analogous feature with REA. Record the mechanism, sources and remaining unknowns.";
  if (
    decision?.kind === "atomic_fact" &&
    !decision.sources.some((source) => source.basis !== "inferred")
  )
    return "Reopen this fact and cite an observed or derived source. A hypothesis needs an experiment or further decomposition.";
  if (decision?.kind !== "buildable") return undefined;
  if (
    !knowledge.sources.some(
      (source) =>
        source.evidence_id !== undefined && source.basis !== "inferred",
    )
  )
    return "Analyze an analogous implementation with REA. Record observed or derived knowledge with its evidence_id and evidence_bundle. If the mechanism is unresolved, reopen and split this module.";
  if (knowledge.how_it_works === undefined)
    return "Record how_it_works, including how the observed mechanism will be adapted and tested. Retain its evidence citations.";
  return undefined;
};
