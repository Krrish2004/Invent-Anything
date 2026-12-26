import type { ToolPlan, ToolRecord } from "./toolCreator.js";

/** Resolve named prerequisites before allocating any child projects. */
export const orderedTools = (
  plan: ToolPlan,
  installed: readonly ToolRecord[],
) => {
  const available = new Map(installed.map((record) => [record.id, record]));
  const todo = new Map(plan.tools.map((tool) => [tool.id, tool]));
  if (todo.size !== plan.tools.length)
    throw new Error("Each tool needs a unique ID.");
  const visiting = new Set<string>();
  const seen = new Set<string>();
  const result: ToolPlan["tools"] = [];
  const visit = (id: string) => {
    if (seen.has(id)) return;
    const tool = todo.get(id);
    const record = available.get(id);
    if (record !== undefined) {
      if (tool !== undefined && tool.description !== record.description)
        throw new Error(
          `Review the installed ia_${id} contract or choose a distinct ID.`,
        );
      return;
    }
    if (tool === undefined)
      throw new Error(`Declare the missing dependency ${id} in the plan.`);
    if (visiting.has(id)) throw new Error(`Tool dependency cycle at ${id}.`);
    visiting.add(id);
    for (const dependency of tool.depends_on) visit(dependency);
    visiting.delete(id);
    seen.add(id);
    result.push(tool);
  };
  for (const tool of plan.tools) visit(tool.id);
  return result;
};
