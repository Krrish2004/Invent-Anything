import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { inventionLedgerSchema } from "./inventionLedger.js";
import type { InventionLedger } from "./inventionLedger.js";
import { glueFreeSplits } from "./inventionTidy.js";

const golden = (name: string): InventionLedger =>
  inventionLedgerSchema.parse(
    JSON.parse(
      readFileSync(
        join(process.cwd(), "tests/fixtures/invention/golden", name),
        "utf8",
      ),
    ),
  );

describe("glueFreeSplits", () => {
  it("lists a split with no build and no integration", () => {
    expect(glueFreeSplits(golden("basic.ledger.json"))).toEqual(["1"]);
  });

  it("skips a split that declared integration", () => {
    expect(glueFreeSplits(golden("v5.ledger.json"))).toEqual([]);
  });

  it("skips splits that have build files and lists the rest in pre-order", () => {
    // growth: 1.2 has a build with files; 1.1 declared integration none; 1 has neither.
    expect(glueFreeSplits(golden("growth.ledger.json"))).toEqual(["1"]);
  });

  it("counts a build with no files as glue free", () => {
    const ledger = golden("basic.ledger.json");
    const root = ledger.nodes["1"];
    if (root === undefined) throw new Error("no root");
    const withEmptyBuild: InventionLedger = {
      ...ledger,
      nodes: {
        ...ledger.nodes,
        "1": {
          ...root,
          build: {
            build_id: 99,
            passed: true,
            attempts: 1,
            files: [],
            test_files: [],
            loc: 0,
            test_command: ["npm", "test"],
            exit_code: 0,
            duration_ms: 1,
            upstream_build_ids: [],
          },
        },
      },
    };
    expect(glueFreeSplits(withEmptyBuild)).toEqual(["1"]);
  });
});
