import { describe, expect, it } from "vitest";
import { unrunnableTestCommandReason } from "./inventionRunnableTestCommand.js";
import { inventionTestCommandSchema } from "./inventionTestCommand.js";

describe("test_command that cannot run", () => {
  it("refuses a first element holding a whole command", () => {
    const command = ["npm test -- test/cli.test.js"];
    expect(unrunnableTestCommandReason(command)).toBe(
      'test_command\'s first element "npm test -- test/cli.test.js" holds a whole command; give each word as its own element, e.g. ["npm","test","--","test/cli.test.js"].',
    );
    expect(inventionTestCommandSchema.safeParse(command).success).toBe(true);
  });

  it("cuts a long quoted element to 80 characters", () => {
    const long = `npm test ${"x".repeat(100)}`;
    expect(unrunnableTestCommandReason([long])).toContain(
      `"${long.slice(0, 80)}"`,
    );
    expect(unrunnableTestCommandReason([long])).not.toContain(long);
  });

  it.each([["test/count.test.js"], ["tests/test_a.py", "-v"], ["a.mjs"]])(
    "refuses a test file as the program %j",
    (...command) => {
      expect(unrunnableTestCommandReason(command)).toContain(
        "starts with the test file",
      );
      expect(inventionTestCommandSchema.safeParse(command).success).toBe(true);
    },
  );

  it("quotes the test file and suggests node --test", () => {
    expect(unrunnableTestCommandReason(["test/count.test.js"])).toBe(
      'test_command starts with the test file "test/count.test.js"; start with the program that runs it, e.g. ["node","--test","test/count.test.js"].',
    );
  });

  it.each([
    ["node", "--test", "test/a.test.js"],
    ["npm", "test", "--", "test/a.test.js"],
    ["python", "-m", "pytest", "tests/test_a.py"],
    ["./run-tests.sh"],
    ["qemu-system-x86_64", "-kernel", "build/kernel.bin"],
  ])("accepts %j", (...command) => {
    expect(unrunnableTestCommandReason(command)).toBeUndefined();
  });

  it("still reports node --test on a directory", () => {
    expect(unrunnableTestCommandReason(["node", "--test", "test/"])).toContain(
      "on a directory",
    );
  });
});
