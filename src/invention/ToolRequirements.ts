import { randomUUID } from "node:crypto";
import { readFile, writeFile, link, unlink } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  toolIdSchema,
  toolPlanSchema,
  type ToolPlan,
} from "../domain/invention/toolCreator.js";
import { ToolRegistry } from "./ToolRegistry.js";

const declaration = toolPlanSchema.shape.tools.element;
const requirements = z.strictObject({
  required: z.array(toolIdSchema),
  project: declaration.optional(),
});
type Requirements = z.output<typeof requirements>;
const pathOf = (workspace: string, name: string) =>
  join(workspace, ".ia", name + ".json");
const read = async (workspace: string, name: string) => {
  try {
    return requirements.parse(
      JSON.parse(await readFile(pathOf(workspace, name), "utf8")),
    );
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw cause;
  }
};

const save = async (workspace: string, name: string, value: Requirements) => {
  const temp = pathOf(workspace, randomUUID());
  await writeFile(temp, JSON.stringify(value, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  try {
    await link(temp, pathOf(workspace, name));
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
    if (!isDeepStrictEqual(await read(workspace, name), value))
      throw new Error(
        `Conflicting tool declaration in ${workspace}. Review the saved ${name}.json before changing requirements.`,
      );
  } finally {
    await unlink(temp);
  }
};

export const declareProjectTools = async (plan: ToolPlan) => {
  const required = [
    ...new Set(plan.tools.flatMap((tool) => [tool.id, ...tool.depends_on])),
  ].sort();
  await save(plan.workspace, "toolset", { required });
};
export const declareTool = (
  workspace: string,
  project: ToolPlan["tools"][number],
) => save(workspace, "tool-project", { required: project.depends_on, project });
export const toolDeclaration = async (workspace: string) =>
  (await read(workspace, "tool-project"))?.project;

export const missingTools = async (
  workspace: string,
  registry = new ToolRegistry(),
) => {
  const direct = await read(workspace, "toolset");
  const child = await read(workspace, "tool-project");
  const ids = new Set([
    ...(direct?.required ?? []),
    ...(child?.required ?? []),
  ]);
  if (ids.size === 0) return [];
  const installed = new Set(
    (await registry.list([])).map((record) => record.id),
  );
  const missing: string[] = [];
  for (const id of ids) {
    if (!installed.has(id)) missing.push(id);
    else await registry.admit(id);
  }
  return missing;
};

/** A reused parent tool may hide already-provisioned descendants from discovery. */
export const priorRequirements = async (workspace: string) =>
  (await read(workspace, "toolset"))?.required ?? [];
