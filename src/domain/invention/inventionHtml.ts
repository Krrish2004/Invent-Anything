import { INVENTION_NODE_LOC_LIMIT } from "./inventionLedger.js";
import type {
  InventionBuild,
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import {
  BOM_HEADERS,
  bomCells,
  billOfMaterials,
} from "./inventionBillOfMaterials.js";
import { inventionProgress } from "./inventionProgress.js";
import { INVENTION_NODE_STATUSES } from "./inventionStatus.js";
import type { InventionNodeStatus } from "./inventionStatus.js";
import { childIdsOf } from "./inventionTreeShape.js";
import { inventionVerdict } from "./inventionVerdict.js";

type Statuses = ReadonlyMap<string, InventionNodeStatus>;

const HUES: Record<InventionNodeStatus, [string, string]> = {
  needs_knowledge: ["#8250df", "#c297ff"],
  needs_decision: ["#bf8700", "#e3b341"],
  needs_resolution: ["#cf222e", "#ff7b72"],
  blocked: ["#6e7781", "#9198a1"],
  waiting: ["#0969da", "#58a6ff"],
  ready_to_build: ["#bc4c00", "#ffa657"],
  stale: ["#9a6700", "#d29922"],
  complete: ["#1a7f37", "#3fb950"],
};

const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const badgeRules = (dark: boolean): string =>
  INVENTION_NODE_STATUSES.map((status) => {
    const [light, night] = HUES[status];
    return `.st-${status}{--hue:${dark ? night : light}}`;
  }).join("");

const STYLE = `:root{color-scheme:light dark;--bg:#fff;--fg:#1f2328;--muted:#656d76;--line:#d0d7de;--card:#f6f8fa;${badgeRules(false)}}
@media (prefers-color-scheme: dark){:root{--bg:#0d1117;--fg:#e6edf3;--muted:#9198a1;--line:#30363d;--card:#161b22;${badgeRules(true)}}}
body{margin:0 auto;max-width:60rem;padding:2rem 1rem;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
h1{margin:0 0 .25rem}header{margin-bottom:1.5rem}header p{margin:.25rem 0;color:var(--muted)}
details{margin:.4rem 0 .4rem 1.1rem;border-left:2px solid var(--line);padding-left:.75rem}
summary{cursor:pointer;padding:.25rem 0}
.badge{display:inline-block;margin-left:.5rem;padding:0 .5rem;border:1px solid var(--hue);border-radius:1rem;color:var(--hue);font-size:.8rem}
.body{background:var(--card);border-radius:.4rem;padding:.5rem 1rem;margin:.25rem 0 .5rem}
.body dt{font-weight:600;margin-top:.5rem}.body dd{margin:0;white-space:pre-wrap}
table{border-collapse:collapse;margin:.5rem 0 1.5rem}th,td{border:1px solid var(--line);padding:.25rem .6rem;text-align:left}
code{font:.9em ui-monospace,SFMono-Regular,Menlo,monospace}`;

const field = (label: string, value: string | undefined): string =>
  value === undefined || value === ""
    ? ""
    : `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`;

const decisionFields = (decision: InventionDecision | null): string => {
  if (decision === null) return field("Decision", "none yet");
  switch (decision.kind) {
    case "split":
      return (
        field(
          "Decision",
          `split, integration ${decision.integration ?? "tests"}`,
        ) + field("Glue", decision.glue)
      );
    case "atomic_fact":
      return (
        field("Decision", "atomic fact") +
        field("Statement", decision.statement)
      );
    case "blocked":
      return (
        field(
          "Decision",
          decision.invariant === true ? "blocked by an invariant" : "blocked",
        ) +
        field("Constraint", decision.constraint) +
        field("Unblock condition", decision.unblock_condition ?? undefined) +
        field("Best achievable", decision.best_achievable)
      );
    case "buildable":
      return (
        field("Decision", `buildable, about ${decision.estimated_loc} lines`) +
        field("Interface", decision.interface) +
        field("Approach", decision.approach) +
        field("Test plan", decision.test_plan) +
        field("Files", decision.files?.join(", "))
      );
  }
};

const buildFields = (build: InventionBuild | null): string => {
  if (build === null) return "";
  const spill = build.loc > INVENTION_NODE_LOC_LIMIT ? ", spilled" : "";
  const mutation =
    build.mutation === undefined
      ? ""
      : `, mutation ${build.mutation.killed}/${build.mutation.mutants}`;
  return (
    field(
      "Build",
      `${build.passed ? "passed" : "failed"}, ${build.loc} lines${spill}${mutation}`,
    ) +
    field("Build files", build.files.map((file) => file.path).join(", ")) +
    field("Test files", build.test_files.map((file) => file.path).join(", "))
  );
};

const bodyOf = (node: InventionNode): string => {
  const known = node.knowledge;
  return `<dl class="body">${field("Goal", node.goal)}${
    known === null
      ? field("Knowledge", "none yet")
      : field("What it is", known.what_it_is) +
        field("What it does", known.what_it_does) +
        field("How it works", known.how_it_works)
  }${decisionFields(node.decision)}${buildFields(node.build)}</dl>`;
};

const nodeHtml = (
  ledger: InventionLedger,
  statuses: Statuses,
  id: string,
): string => {
  if (!Object.hasOwn(ledger.nodes, id)) return "";
  const node = ledger.nodes[id] as InventionNode;
  const status = statuses.get(id) ?? "needs_knowledge";
  const below = childIdsOf(id)
    .map((child) => nodeHtml(ledger, statuses, child))
    .join("");
  return `<details open><summary><code>${escapeHtml(id)}</code> ${escapeHtml(node.title)}<span class="badge st-${status}">${status}</span></summary>${bodyOf(node)}${below}</details>`;
};

const bomHtml = (ledger: InventionLedger, statuses: Statuses): string => {
  const rows = billOfMaterials(ledger, statuses);
  if (rows.length === 0) return "";
  const cells = (tag: string, list: readonly string[]): string =>
    `<tr>${list.map((c) => `<${tag}>${escapeHtml(c)}</${tag}>`).join("")}</tr>`;
  return `<section><h2>Bill of materials</h2><table>${cells("th", BOM_HEADERS)}${rows.map((r) => cells("td", bomCells(r))).join("")}</table></section>
`;
};

/** A complete, script-free HTML page showing the invention tree with statuses, verdict and progress; all text is escaped. */
export const inventionHtml = (
  ledger: InventionLedger,
  statuses: Statuses,
): string => {
  const verdict = inventionVerdict(ledger, statuses);
  const p = inventionProgress(ledger, statuses);
  const root = ledger.nodes["1"];
  const name = escapeHtml(ledger.name);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name}</title><style>${STYLE}</style></head>
<body><header><h1>${name}</h1>
<p>${escapeHtml(root?.goal ?? "")}</p>
<p>Verdict: <strong>${verdict.kind}</strong>, ${verdict.remaining_estimated_loc} lines remaining</p>
<p>${p.nodes} nodes, ${p.leaves} leaves, ${p.complete} complete, ${p.ready_to_build} ready, ${p.waiting} waiting, ${p.blocked} blocked; ${p.built_loc}/${p.estimated_loc} lines built</p></header>
${bomHtml(ledger, statuses)}${nodeHtml(ledger, statuses, "1")}</body></html>
`;
};
