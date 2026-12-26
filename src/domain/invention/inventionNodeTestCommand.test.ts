import { describe, expect, it } from "vitest";
import { nodeTestDirectoryReason } from "./inventionNodeTestCommand.js";
import { inventionTestCommandSchema } from "./inventionTestCommand.js";

describe("node --test on a directory", () => {
  it.each([
    ["node", "--test", "test/"],
    ["node", "--test", "--test-reporter=spec", "./tests/"],
  ])("refuses %j", (...command) => {
    expect(nodeTestDirectoryReason(command)).toContain("on a directory");
    // The persisted-ledger schema stays lenient so old ledgers still parse.
    expect(inventionTestCommandSchema.safeParse(command).success).toBe(true);
  });

  it.each([
    ["node", "--test"],
    ["node", "--test", "test/a.test.js"],
    ["node", "--test", "test/**/*.test.js"],
    ["npm", "test", "--", "test/"],
    ["node", "scripts/probe.mjs", "out/"],
  ])("accepts %j", (...command) => {
    expect(nodeTestDirectoryReason(command)).toBeUndefined();
    expect(inventionTestCommandSchema.safeParse(command).success).toBe(true);
  });
});
