import { beforeEach, describe, expect, it, vi } from "vitest";

import { AnalysisInputError } from "../domain/analysisErrorCore.js";

const failure = vi.hoisted(() => ({ cause: undefined as unknown }));

vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs/promises")>()),
  readFile: async () => {
    throw failure.cause;
  },
}));

const { readInventionConfig, inventionConfigPath } =
  await import("./InventionConfigFile.js");

const message = async (): Promise<string> => {
  const result = await readInventionConfig("/ws", "op");
  if (result.ok) throw new Error("expected a refusal");
  return (result.error as AnalysisInputError).userMessage ?? "";
};

describe("read failures without an error code", () => {
  beforeEach(() => {
    failure.cause = undefined;
  });

  it("reports the message of an error with no code", async () => {
    failure.cause = new Error("disk on fire");
    expect(await message()).toBe(
      `Cannot read config ${inventionConfigPath("/ws")}: disk on fire`,
    );
  });

  it("reports a thrown non-error as a string", async () => {
    failure.cause = "weird";
    expect(await message()).toBe(
      `Cannot read config ${inventionConfigPath("/ws")}: weird`,
    );
  });

  it("reports the code of an error that has one", async () => {
    failure.cause = Object.assign(new Error("x"), { code: "EACCES" });
    expect(await message()).toBe(
      `Cannot read config ${inventionConfigPath("/ws")}: EACCES`,
    );
  });
});
