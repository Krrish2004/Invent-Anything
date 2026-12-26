import { describe, expect, it } from "vitest";
import { inventionHtml } from "./inventionHtml.js";
import type {
  InventionBuild,
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import {
  INVENTION_NODE_STATUSES,
  inventionStatuses,
} from "./inventionStatus.js";

const knowledge = {
  what_it_is: "a thing",
  what_it_does: "does it",
  how_it_works: "by magic",
  sources: [{ basis: "observed" as const, reference: "ref" }],
};
const buildable: InventionDecision = {
  kind: "buildable",
  interface: "export const x",
  approach: "plain",
  test_plan: "cases",
  estimated_loc: 5,
  depends_on: [],
  files: ["src/x.ts"],
};
const build: InventionBuild = {
  build_id: 1,
  passed: true,
  attempts: 1,
  files: [{ path: "src/x.ts", sha256: "a".repeat(64), loc: 5 }],
  test_files: [{ path: "src/x.test.ts", sha256: "b".repeat(64), loc: 3 }],
  loc: 5,
  test_command: ["x"],
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids: [],
  mutation: { mutants: 4, killed: 3 },
};
const node = (
  id: string,
  decision: InventionDecision | null,
  title = `T${id}`,
  built: InventionBuild | null = null,
): InventionNode => ({
  node_id: id,
  title,
  goal: `goal ${id}`,
  knowledge: decision === null ? null : knowledge,
  decision,
  build: built,
});
const ledgerOf = (
  name: string,
  ...nodes: InventionNode[]
): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name,
  revision: 1,
  nodes: Object.fromEntries(nodes.map((n) => [n.node_id, n])),
});
const render = (ledger: InventionLedger) =>
  inventionHtml(ledger, inventionStatuses(ledger));
const split: InventionDecision = { kind: "split", glue: "join" };

describe("inventionHtml", () => {
  it("escapes hostile text everywhere", () => {
    const hostile = `<img src=x onerror=alert(1)> & "q" 'a'`;
    const html = render(
      ledgerOf(hostile, node("1", buildable, hostile, build)),
    );
    expect(html).not.toContain("<img");
    expect(html).toContain(
      "&lt;img src=x onerror=alert(1)&gt; &amp; &quot;q&quot; &#39;a&#39;",
    );
  });

  it("is a self-contained page with no script", () => {
    const html = render(ledgerOf("n", node("1", null)));
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html.toLowerCase()).not.toContain("<script");
    expect(html).toContain("prefers-color-scheme: dark");
    expect(html).not.toMatch(/<link|src="http/u);
  });

  it("nests details like the tree, in pre-order", () => {
    const html = render(
      ledgerOf(
        "n",
        node("1", split),
        node("1.1", split),
        node("1.1.1", buildable),
        node("1.1.2", buildable),
        node("1.2", buildable),
      ),
    );
    expect(html.match(/<details/gu)).toHaveLength(5);
    const order = ["1.1.1", "1.1.2", "1.2"].map((id) =>
      html.indexOf(`<summary><code>${id}</code>`),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html.indexOf("<summary><code>1</code>")).toBeLessThan(order[0] ?? 0);
    const depth = (id: string) => {
      const before = html.slice(0, html.indexOf(`<summary><code>${id}</code>`));
      return (
        (before.match(/<details/gu)?.length ?? 0) -
        (before.match(/<\/details>/gu)?.length ?? 0)
      );
    };
    expect([depth("1"), depth("1.1"), depth("1.1.1"), depth("1.2")]).toEqual([
      1, 2, 3, 2,
    ]);
  });

  it("styles every status with its own class", () => {
    const html = render(ledgerOf("n", node("1", null)));
    for (const status of INVENTION_NODE_STATUSES)
      expect(html).toContain(`.st-${status}`);
  });

  it("shows verdict, progress, files, tests and mutation", () => {
    const html = render(ledgerOf("n", node("1", buildable, "T", build)));
    expect(html).toContain("complete");
    expect(html).toContain("src/x.ts");
    expect(html).toContain("src/x.test.ts");
    expect(html).toContain("3/4");
    expect(html).toContain("export const x");
  });
});
