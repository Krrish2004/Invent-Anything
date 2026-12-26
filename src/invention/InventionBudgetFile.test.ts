import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import {
  inventionBudgetPath,
  readInventionBudget,
} from "./InventionBudgetFile.js";

const plant = async (text: string): Promise<string> => {
  const workspace = await createTestTempDirectory("rea-invention-");
  await mkdir(join(workspace, ".ia"));
  await writeFile(join(workspace, ".ia", "budget.json"), text, "utf8");
  return workspace;
};

const refusal = async (text: string): Promise<string> => {
  const result = await readInventionBudget(await plant(text), "op");
  if (result.ok) throw new Error("expected a refusal");
  expect(result.error).toBeInstanceOf(AnalysisInputError);
  return (result.error as AnalysisInputError).userMessage ?? "";
};

describe("inventionBudgetPath", () => {
  it("is the budget file inside the workspace", () => {
    expect(inventionBudgetPath("/work/space")).toBe(
      join("/work/space", ".ia", "budget.json"),
    );
  });
});

describe("readInventionBudget", () => {
  it("reads null when the file is missing", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    expect(await readInventionBudget(workspace, "op")).toEqual({
      ok: true,
      value: null,
    });
  });

  it("reads a good file with a ceiling, a day cap and shares", async () => {
    const budget = {
      ceiling_usd: 40,
      per_day_usd: 10,
      shares: { mm: 0.5, "drivers/gpu": 0.25 },
    };
    const result = await readInventionBudget(
      await plant(JSON.stringify(budget)),
      "op",
    );
    expect(result).toEqual({ ok: true, value: budget });
  });

  it("reads a ceiling alone", async () => {
    expect(
      await readInventionBudget(await plant('{"ceiling_usd":0.01}'), "op"),
    ).toEqual({ ok: true, value: { ceiling_usd: 0.01 } });
  });

  it("refuses broken JSON and names the path", async () => {
    const message = await refusal("{nope");
    expect(message).toContain("not valid JSON");
    expect(message).toContain(".ia/budget.json");
  });

  it("refuses an unknown key and names the schema, never a budget that silently does not apply", async () => {
    const message = await refusal('{"ceiling_usd":40,"cap_usd":10}');
    expect(message).toContain("budget schema");
    expect(message).toContain("cap_usd");
  });

  it("refuses a share under __proto__, which a record parse would drop in silence", async () => {
    const message = await refusal(
      '{"ceiling_usd":40,"shares":{"__proto__":0.5}}',
    );
    expect(message).toContain("budget schema");
    expect(message).toContain("__proto__");
  });

  it("refuses a zero ceiling and a share above 1", async () => {
    expect(await refusal('{"ceiling_usd":0}')).toContain("ceiling_usd");
    expect(await refusal('{"ceiling_usd":40,"shares":{"mm":1.5}}')).toContain(
      "shares",
    );
  });
});
