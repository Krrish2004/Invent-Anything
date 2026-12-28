import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { connectLocalToolsMcp } from "../../fixtures/localToolsMcp.js";

it("runs both installed recipes through MCP and the CLI, including failures beyond the page", async () => {
  const workspace = await createTestTempDirectory("ia-recipes-");
  const { call } = await connectLocalToolsMcp({
    IA_TOOL_HOME: join(workspace, "registry"),
  });
  const guide = await readFile(
    "docs/guides/invention/software-recipes.md",
    "utf8",
  );
  const requests = Array.from(
    guide.matchAll(/```json\r?\n([\s\S]+?)\r?\n```/g),
    (match) => ({
      ...JSON.parse(match[1]!),
      workspace,
    }),
  );
  expect(requests).toHaveLength(2);
  const search = await call("search_guidance", { query: "software recipe" });
  expect(search.structuredContent).toMatchObject({
    sections: expect.arrayContaining([
      expect.objectContaining({ document: "software-recipes" }),
    ]),
  });
  const started = await call("start_invention", {
    workspace,
    name: "Counter",
    goal: "Count records",
  });
  expect(started.isError).not.toBe(true);
  const requirement = {
    id: "R1",
    source: { location: "spec.md" },
    obligation: "Count lines",
    acceptance: "Check output",
    node_ids: ["1"],
  };
  const built = await call("build_requirement_ledger", {
    workspace,
    requirements: [
      {
        ...requirement,
        id: "R0",
        disposition: "excluded",
        scope_reason: "User excluded the draft",
      },
      requirement,
    ],
  });
  expect(built.isError).not.toBe(true);
  for (const request of requests) {
    const response = await call("evaluate_requirement_coverage", request);
    expect(response.structuredContent).toMatchObject({
      review: { passed: false, steps: expect.any(Array) },
      counts: { excluded: 1, missing_checkpoint: 1 },
    });
    const execution = promisify(execFile)(process.execPath, [
      "scripts/ia.mjs",
      "evaluate-requirement-coverage",
      JSON.stringify(request),
      "--json",
    ]);
    await expect(execution).rejects.toMatchObject({ code: 1 });
    const output = await execution.catch((error: { stdout: string }) => error);
    expect(JSON.parse(output.stdout)).toEqual(response.structuredContent);
  }
  const paged = await call("evaluate_requirement_coverage", {
    ...requests[0],
    limit: 1,
  });
  expect(paged.structuredContent).toMatchObject({
    requirements: [{ id: "R0" }],
    review: { passed: false },
  });
  for (const checks of [["shell"], ["complete_build", "complete_build"]]) {
    const invalid = await call("evaluate_requirement_coverage", {
      workspace,
      review: { checks },
    });
    expect(invalid.isError).toBe(true);
  }
}, 30000);
