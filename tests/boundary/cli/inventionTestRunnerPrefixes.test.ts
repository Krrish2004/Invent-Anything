import { describe, expect, it } from "vitest";

import { CLAUDE_BUILDER_TOOLS } from "../../../src/cli/inventionBuilderCommand.js";
import { TEST_RUNNER_PREFIXES } from "../../../src/domain/invention/inventionTestCommandGuard.js";

/** A Bash permission of the builder: `Bash(<prefix>:*)` allows every command that starts with the prefix. */
const BASH_ENTRY = /^Bash\((.+):\*\)$/u;

const bash = CLAUDE_BUILDER_TOOLS.filter((tool) => tool.startsWith("Bash"));
const prefixes = bash.flatMap((tool) => BASH_ENTRY.exec(tool)?.[1] ?? []);

describe("the test runners a builder may run", () => {
  it("gives every Bash permission of the builder as Bash(<prefix>:*)", () => {
    expect(bash.length).toBeGreaterThan(0);
    expect(prefixes).toHaveLength(bash.length);
    expect(new Set(prefixes).size).toBe(prefixes.length);
  });

  it("allows the builder exactly the prefixes of the test command guard", () => {
    expect(prefixes.toSorted()).toEqual(TEST_RUNNER_PREFIXES.toSorted());
  });
});
