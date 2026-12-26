import { describe, expect, it } from "vitest";
import { inventionBrief } from "./inventionBrief.js";
import type {
  InventionKnowledge,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { inventionStatuses } from "./inventionStatus.js";

const knowledge: InventionKnowledge = {
  what_it_is: "a",
  what_it_does: "b",
  sources: [{ basis: "observed", reference: "r" }],
};
const file = (path: string) => ({ path, sha256: "a".repeat(64), loc: 1 });
const build = (path: string) => ({
  build_id: 1,
  passed: true,
  attempts: 1,
  files: [file(path)],
  test_files: [file(path.replace(".ts", ".test.ts"))],
  loc: 1,
  test_command: ["x"],
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids: [],
});
const node = (
  id: string,
  decision: InventionNode["decision"],
  built: InventionNode["build"] = null,
): InventionNode => ({
  node_id: id,
  title: `T${id}`,
  goal: `G${id}`,
  knowledge,
  decision,
  build: built,
});
const leaf = (dependsOn: string[]) =>
  ({
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: dependsOn,
  }) as const;

const ledger: InventionLedger = {
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 2,
  nodes: Object.fromEntries(
    [
      node("1", { kind: "split", glue: "PARENT GLUE" }),
      node("1.1", leaf([]), build("src/dep.ts")),
      node("1.2", leaf(["1.1"])),
    ].map((entry) => [entry.node_id, entry]),
  ),
};
const brief = (id: string) =>
  inventionBrief(ledger, inventionStatuses(ledger), id, "/w");

describe("inventionBrief", () => {
  it("joins sections, parent glue, upstream files and the submit JSON", () => {
    const result = brief("1.2");
    expect(result.ok).toBe(true);
    const text = result.ok ? result.value : "";
    expect(text).toContain("# Node 1.2: T1.2");
    expect(text).toContain("PARENT GLUE");
    expect(text).toContain("src/dep.ts");
    expect(text).toContain("src/dep.test.ts");
    expect(text).toContain('"require_red": true');
    expect(text).toContain('"node_id": "1.2"');
  });

  it("excludes the node's own files from the do-not-touch list", () => {
    const text = brief("1.1");
    expect(text.ok && text.value).not.toContain("- `src/dep.ts`");
  });

  it("omits parent glue for the root", () => {
    const result = brief("1");
    expect(result.ok && result.value).not.toContain("Parent glue");
  });

  it("refuses unknown, undecided, atomic and blocked nodes", () => {
    expect(brief("1.1.1")).toMatchObject({ error: { rule: "unknown_node" } });
    const refuse = (decision: InventionNode["decision"]) => {
      const single = {
        ...ledger,
        nodes: { "1": node("1", decision) },
      };
      return inventionBrief(single, inventionStatuses(single), "1", "/w");
    };
    expect(refuse(null)).toMatchObject({ error: { rule: "not_decided" } });
    expect(
      refuse({
        kind: "atomic_fact",
        statement: "s",
        sources: knowledge.sources,
      }),
    ).toMatchObject({ error: { rule: "not_buildable" } });
    expect(
      refuse({ kind: "blocked", constraint: "c", unblock_condition: null }),
    ).toMatchObject({ error: { rule: "not_buildable" } });
  });
});
