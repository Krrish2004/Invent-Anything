import { describe, expect, it } from "vitest";

import {
  inventionCatalogSearchResultSchema,
  inventionConfigureResultSchema,
  inventionResultSchema,
} from "../../domain/invention/inventionResults.js";
import { INVENTION_TOOL_CONTRACTS } from "./inventionToolContracts.js";

describe("INVENTION_TOOL_CONTRACTS", () => {
  it("lists the invention tools in table order", () => {
    expect(INVENTION_TOOL_CONTRACTS.map(({ name }) => name)).toEqual([
      "start_invention",
      "propose_invention_tree",
      "record_invention_knowledge",
      "decide_invention_node",
      "submit_invention_build",
      "inspect_invention",
      "gather_invention_knowledge",
      "claim_invention_node",
      "publish_invention_to_catalog",
      "search_invention_catalog",
      "extend_invention_tree",
      "reverify_invention",
      "survey_invention_tests",
      "verify_invention",
      "adopt_invention",
      "configure_invention",
      "tidy_invention_tree",
      "dispatch_invention",
      "plan_invention",
      "harden_invention",
      "repair_invention",
    ]);
  });

  it("parses every example with its own input schema", () => {
    for (const contract of INVENTION_TOOL_CONTRACTS) {
      expect(contract.examples.length, contract.name).toBeGreaterThan(0);
      for (const example of contract.examples) {
        const parsed = contract.inputSchema.safeParse(example.input);
        expect(parsed.success, `${contract.name}: ${example.title}`).toBe(true);
      }
    }
  });

  it("shares one output schema, except catalog search and configure, and application delivery", () => {
    const own = {
      search_invention_catalog: inventionCatalogSearchResultSchema,
      configure_invention: inventionConfigureResultSchema,
    } as const;
    for (const contract of INVENTION_TOOL_CONTRACTS) {
      expect(contract.outputSchema, contract.name).toBe(
        own[contract.name as keyof typeof own] ?? inventionResultSchema,
      );
      expect(contract.kind, contract.name).toBe("application");
      expect(contract.returnsTargetContent, contract.name).toBe(true);
      expect(contract.description.length, contract.name).toBeGreaterThan(0);
    }
  });

  it("marks only inspect and catalog search read-only", () => {
    const readOnly = INVENTION_TOOL_CONTRACTS.filter(
      ({ annotations }) => annotations.readOnlyHint === true,
    ).map(({ name }) => name);
    expect(readOnly).toEqual(["inspect_invention", "search_invention_catalog"]);
  });

  it("declares maintenance effects across supported inputs", () => {
    const by = (name: string) =>
      INVENTION_TOOL_CONTRACTS.find((contract) => contract.name === name);
    for (const name of [
      "reverify_invention",
      "survey_invention_tests",
      "verify_invention",
      "adopt_invention",
      "harden_invention",
      "repair_invention",
    ]) {
      expect(by(name)?.effects, name).toMatchObject({
        writesFilesystem: true,
        launchesProcess: true,
        executesForeignCode: true,
      });
      expect(by(name)?.annotations, name).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      });
    }
    expect(by("extend_invention_tree")?.effects).toMatchObject({
      writesFilesystem: true,
      launchesProcess: false,
    });
  });

  it("marks configure and tidy as non-idempotent plain writers", () => {
    for (const name of ["configure_invention", "tidy_invention_tree"]) {
      const contract = INVENTION_TOOL_CONTRACTS.find((c) => c.name === name);
      expect(contract?.effects, name).toMatchObject({
        writesFilesystem: true,
        launchesProcess: false,
        executesForeignCode: false,
      });
      expect(contract?.annotations.idempotentHint, name).toBe(false);
      expect(contract?.annotations.readOnlyHint, name).not.toBe(true);
    }
  });

  it("marks plan_invention as a non-idempotent process runner of the user's planner", () => {
    const contract = INVENTION_TOOL_CONTRACTS.find(
      (c) => c.name === "plan_invention",
    );
    expect(contract?.effects).toMatchObject({
      writesFilesystem: true,
      launchesProcess: true,
      executesForeignCode: true,
    });
    expect(contract?.annotations.idempotentHint).toBe(false);
  });

  it("marks dispatch_invention as a non-idempotent process runner of foreign code", () => {
    const contract = INVENTION_TOOL_CONTRACTS.find(
      (c) => c.name === "dispatch_invention",
    );
    expect(contract?.effects).toMatchObject({
      writesFilesystem: true,
      launchesProcess: true,
      executesForeignCode: true,
    });
    expect(contract?.annotations.idempotentHint).toBe(false);
    expect(contract?.annotations.destructiveHint).toBe(true);
  });

  it("marks submit_invention_build destructive because it runs foreign code", () => {
    const submit = INVENTION_TOOL_CONTRACTS.find(
      ({ name }) => name === "submit_invention_build",
    );
    expect(submit?.annotations.destructiveHint).toBe(true);
  });

  it("marks the three writing agent tools non-idempotent writers", () => {
    for (const name of [
      "gather_invention_knowledge",
      "claim_invention_node",
      "publish_invention_to_catalog",
    ]) {
      const contract = INVENTION_TOOL_CONTRACTS.find((c) => c.name === name);
      expect(contract?.effects.writesFilesystem, name).toBe(true);
      expect(contract?.annotations.idempotentHint, name).toBe(false);
    }
    const search = INVENTION_TOOL_CONTRACTS.find(
      (c) => c.name === "search_invention_catalog",
    );
    expect(search?.annotations.idempotentHint).toBe(true);
  });
});
