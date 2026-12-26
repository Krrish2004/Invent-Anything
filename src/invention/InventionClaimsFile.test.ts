import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import type { InventionClaim } from "../domain/invention/inventionClaims.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import {
  readInventionClaims,
  writeInventionClaims,
} from "./InventionClaimsFile.js";

const claim: InventionClaim = {
  node_id: "1.1",
  agent: "builder-a",
  claimed_at: "2026-01-01T00:00:00Z",
  expires_at: "2026-01-01T01:00:00Z",
};

const refusal = (result: { ok: boolean; error?: unknown }): string => {
  if (result.ok) throw new Error("expected a refusal");
  expect(result.error).toBeInstanceOf(AnalysisInputError);
  return (result.error as AnalysisInputError).userMessage ?? "";
};

const plant = async (workspace: string, text: string) => {
  await mkdir(join(workspace, ".ia"));
  await writeFile(join(workspace, ".ia", "claims.json"), text, "utf8");
};

describe("InventionClaimsFile", () => {
  it("reads an empty list when the file is missing", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    expect(await readInventionClaims(workspace, "op")).toEqual({
      ok: true,
      value: [],
    });
  });

  it("round-trips claims and leaves no temporary file", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    expect(await writeInventionClaims(workspace, [claim], "op")).toEqual({
      ok: true,
      value: null,
    });
    expect(await readInventionClaims(workspace, "op")).toEqual({
      ok: true,
      value: [claim],
    });
    expect(await readdir(join(workspace, ".ia"))).toEqual(["claims.json"]);
    await writeInventionClaims(workspace, [], "op");
    expect(await readFile(join(workspace, ".ia", "claims.json"), "utf8")).toBe(
      "[]\n",
    );
  });

  it("refuses invalid JSON and schema violations", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await plant(workspace, "{nope");
    expect(refusal(await readInventionClaims(workspace, "op"))).toContain(
      "not valid JSON",
    );
    await writeFile(
      join(workspace, ".ia", "claims.json"),
      JSON.stringify([{ ...claim, extra: 1 }]),
      "utf8",
    );
    expect(refusal(await readInventionClaims(workspace, "op"))).toContain(
      "claims schema",
    );
  });

  it("refuses to read when the path is unreadable", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await mkdir(join(workspace, ".ia", "claims.json"), { recursive: true });
    expect(refusal(await readInventionClaims(workspace, "op"))).toContain(
      "Cannot read claims",
    );
  });

  it("refuses to write for a missing workspace or invalid claims", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    expect(
      refusal(
        await writeInventionClaims(join(workspace, "absent"), [claim], "op"),
      ),
    ).toContain("does not exist");
    expect(
      refusal(
        await writeInventionClaims(
          workspace,
          [{ ...claim, node_id: "" }],
          "op",
        ),
      ),
    ).toContain("claims schema");
  });
});
