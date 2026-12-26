import { describe, expect, it } from "vitest";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { membersOf } from "./InventionBatchMembers.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

const scope = {
  workspace: "/work",
  batch: ["1"],
  runner: { command: ["runner"] },
};
const test = "tests/uart.test.ts";
const data = "tests/golden/uart.txt";

const members = (command: string[]) => {
  const ledger = {
    nodes: {
      "1": {
        build: {
          test_files: [{ path: test }, { path: data }],
          test_command: command,
        },
      },
    },
  } as unknown as InventionLedger;
  return membersOf({} as InventionServiceContext, ledger, scope);
};

describe("batch membership", () => {
  it("batches the tests without passing a golden file to the runner", async () => {
    const command = ["runner", test];
    expect(await members(command)).toEqual([
      { id: "1", tests: [test], command },
    ]);
  });

  it.each([
    { command: ["runner", test, data] },
    { command: ["custom-runner", test] },
    { command: ["make", "boot", "TEST=uart"] },
  ])("leaves $command to run on its own", async ({ command }) => {
    expect(await members(command)).toEqual([]);
  });
});
