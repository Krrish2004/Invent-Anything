import { describe, expect, it } from "vitest";

import {
  INVENTION_NODE_LOC_LIMIT,
  INVENTION_NODE_LOC_SPILL_LIMIT,
} from "../../domain/invention/inventionLedger.js";
import {
  decideInventionNodeInputSchema,
  recordInventionKnowledgeInputSchema,
  startInventionInputSchema,
} from "../../domain/invention/inventionRequests.js";
import {
  DECIDE_INVENTION_NODE_TEXT,
  RECORD_INVENTION_KNOWLEDGE_TEXT,
  START_INVENTION_TEXT,
} from "./inventionDecompositionToolTexts.js";

const cases = [
  ["start_invention", START_INVENTION_TEXT, startInventionInputSchema],
  [
    "record_invention_knowledge",
    RECORD_INVENTION_KNOWLEDGE_TEXT,
    recordInventionKnowledgeInputSchema,
  ],
  [
    "decide_invention_node",
    DECIDE_INVENTION_NODE_TEXT,
    decideInventionNodeInputSchema,
  ],
] as const;

describe("decomposition tool texts", () => {
  it("names the buildable reuses option and its refusal", () => {
    expect(DECIDE_INVENTION_NODE_TEXT.description).toContain("reuses");
    expect(DECIDE_INVENTION_NODE_TEXT.description).toContain("catalog_drift");
  });

  describe.each(cases)("%s", (_name, text, schema) => {
    it("has a non-empty description and at least one example", () => {
      expect(text.description.trim()).not.toBe("");
      expect(text.examples.length).toBeGreaterThan(0);
    });

    it("tells the agent about the next step and the buildable frontier", () => {
      expect(text.description).toContain("next");
      expect(text.description).toContain("ready_to_build");
    });

    it("gives every example a title and a valid request in /work/ia-demo", () => {
      for (const example of text.examples) {
        expect(example.title.trim()).not.toBe("");
        expect(example.input["workspace"]).toBe("/work/ia-demo");
        expect(schema.safeParse(example.input).success).toBe(true);
      }
    });
  });

  it("names the five decision kinds and the stopping rule", () => {
    const { description } = DECIDE_INVENTION_NODE_TEXT;
    for (const kind of [
      "split",
      "atomic_fact",
      "buildable",
      "blocked",
      "reopen",
    ]) {
      expect(description).toContain(kind);
    }
    expect(description).toContain("120");
  });

  it("explains the integration decision and demonstrates it", () => {
    expect(DECIDE_INVENTION_NODE_TEXT.description).toContain("integration");
    const found = DECIDE_INVENTION_NODE_TEXT.examples
      .map((example) => example.input["decision"] as Record<string, unknown>)
      .find((decision) => decision["kind"] === "integration");
    expect(found?.["integration"]).toBe("none");
  });

  it("shows a split and a buildable decision", () => {
    const kinds = DECIDE_INVENTION_NODE_TEXT.examples.map(
      (example) => (example.input["decision"] as { kind: string }).kind,
    );
    expect(kinds).toEqual(expect.arrayContaining(["split", "buildable"]));
  });

  it("explains swap, planned files and the spill rule", () => {
    const { description } = DECIDE_INVENTION_NODE_TEXT;
    for (const word of [
      "swap",
      "not_swappable",
      "tree_order",
      "files",
      "240",
      "spilled",
    ])
      expect(description).toContain(word);
    const kinds = DECIDE_INVENTION_NODE_TEXT.examples.map(
      (example) => (example.input["decision"] as { kind: string }).kind,
    );
    expect(kinds).toContain("swap");
  });

  it("keeps the buildable example inside the leaf size limit", () => {
    const example = DECIDE_INVENTION_NODE_TEXT.examples.find(
      (candidate) =>
        (candidate.input["decision"] as { kind: string }).kind === "buildable",
    );
    const decision = example?.input["decision"] as { estimated_loc: number };
    const { estimated_loc } = decision;
    expect(estimated_loc).toBe(40);
    expect(estimated_loc).toBeLessThanOrEqual(INVENTION_NODE_LOC_LIMIT);
  });

  it("states the real leaf and spill limits", () => {
    const { description } = DECIDE_INVENTION_NODE_TEXT;
    expect(description).toContain(`${INVENTION_NODE_LOC_LIMIT}`);
    expect(description).toContain(`${INVENTION_NODE_LOC_SPILL_LIMIT}`);
  });
});

describe("v6 buildable mounts", () => {
  it("documents mounts, the digest view and mount_drift", () => {
    for (const word of [
      "`mounts`",
      "{ workspace, node_id, digest }",
      '`view: "digest"`',
      "mount_drift",
      "mounted_from",
    ])
      expect(DECIDE_INVENTION_NODE_TEXT.description).toContain(word);
  });

  it("accepts a buildable decision with the documented mounts shape", () => {
    const digest = "a".repeat(64);
    const parsed = decideInventionNodeInputSchema.safeParse({
      workspace: "/work/ia-demo",
      node_id: "1.1",
      decision: {
        kind: "buildable",
        interface: "export const x: number",
        approach: "Mount the finished node.",
        test_plan: "Its own tests.",
        estimated_loc: 10,
        mounts: { workspace: "/work/other", node_id: "1.2", digest },
      },
    });
    expect(parsed.success).toBe(true);
  });

  it("sizes existing-leaf examples at one line and plans no files", () => {
    const existing = DECIDE_INVENTION_NODE_TEXT.examples.filter((e) =>
      e.title.startsWith("End a node as existing software"),
    );
    expect(existing.map((e) => e.input["node_id"])).toEqual(["1.1", "1.2"]);
    for (const example of existing) {
      const decision = example.input["decision"] as Record<string, unknown>;
      expect(decision["kind"]).toBe("buildable");
      expect(decision["estimated_loc"]).toBe(1);
      expect(decision["files"]).toBeUndefined();
      expect(decision["existing"]).toBeDefined();
    }
  });
});
