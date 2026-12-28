import { z } from "zod";
import { digestCanonicalValue } from "../canonicalDigest.js";
import type { InventionLedger } from "./inventionLedger.js";
import {
  projectDigest,
  type Checkpoint,
  type ProjectRecords,
  type Requirement,
} from "./projectRecords.js";

const extraCheck = z.enum(["complete_build", "resolved_questions"]);
export const coverageRecipe = z.strictObject({
  checks: z.array(extraCheck).max(2),
  expected_digest: projectDigest.optional(),
});

const action: Record<string, string> = {
  missing_links: "Link the requirement to current project nodes.",
  open_unknowns: "Resolve or recheck the linked questions.",
  missing_checkpoint: "Record an acceptance run against this matrix.",
  stale_checkpoint: "Repeat acceptance on the current revision and matrix.",
  simulated_pass_recorded:
    "Repeat the simulated check in the real environment.",
  untested_pass_recorded: "Exercise the real product and attach evidence.",
  failed: "Investigate the failure and repeat the acceptance check.",
  blocked: "Resolve the recorded blocker before repeating acceptance.",
};

export const reviewResult = z.strictObject({
  passed: z.boolean(),
  digest: projectDigest,
  steps: z.array(
    z.strictObject({
      check: z.enum(["coverage", ...extraCheck.options]),
      passed: z.boolean(),
      detail: z.string(),
    }),
  ),
  replay: coverageRecipe,
});

export function coverageFindings(counts: Record<string, number>) {
  const findings = Object.entries(counts).flatMap(([status, count]) =>
    action[status] && count > 0
      ? [{ status, count, action: action[status] }]
      : [],
  );
  if (!counts.real_pass_recorded)
    findings.push({
      status: "no_real_pass",
      count: 1,
      action:
        "Record at least one required check with passing real execution evidence.",
    });
  return findings;
}

export function runCoverageReview(
  recipe: z.output<typeof coverageRecipe>,
  snapshot: {
    ledger: unknown;
    records: unknown;
    bundle_sha256: string | null;
    coverage: readonly { status: string }[];
  },
  facts: { phase: string; unresolved: number },
) {
  if (new Set(recipe.checks).size !== recipe.checks.length)
    throw new Error("Select each review check once.");
  const digest = digestCanonicalValue({ ...snapshot, checks: recipe.checks });
  if (recipe.expected_digest && recipe.expected_digest !== digest)
    throw new Error(
      "Review inputs changed. Inspect the current project before starting a new review.",
    );
  const required = snapshot.coverage.filter(
    ({ status }) => status !== "excluded" && status !== "approved_change",
  );
  const passes = required.filter(
    ({ status }) => status === "real_pass_recorded",
  ).length;
  const steps: z.output<typeof reviewResult>["steps"] = [
    {
      check: "coverage",
      passed: passes > 0 && passes === required.length,
      detail: `${passes} of ${required.length} required rows have real passes.`,
    },
  ];
  for (const check of recipe.checks) {
    if (check === "complete_build")
      steps.push({
        check,
        passed: facts.phase === "complete",
        detail: facts.phase,
      });
    else
      steps.push({
        check,
        passed: facts.unresolved === 0,
        detail: `${facts.unresolved} unresolved project questions.`,
      });
  }
  return {
    passed: steps.every((step) => step.passed),
    digest,
    steps,
    replay: { checks: recipe.checks, expected_digest: digest },
  };
}

const covers = (
  check: Checkpoint,
  row: Requirement,
  version: number,
  ledgerRevision: number,
) =>
  check.requirement_version === version &&
  check.ledger_revision === ledgerRevision &&
  check.requirement_ids.includes(row.id);

export const questionStatus = (
  question: ProjectRecords["unknowns"][number],
  revision: number,
  version?: number,
) => {
  if (question.status === "open") return "open";
  const resolution = question.resolution;
  if (
    resolution?.ledger_revision !== revision ||
    (question.requirement_ids.length > 0 &&
      resolution.requirement_version !== version)
  )
    return "needs_recheck";
  return "resolved";
};

export const coverageOf = (
  records: ProjectRecords,
  ledger: InventionLedger,
  row: Requirement,
  version: number,
) => {
  const missing_nodes = row.node_ids.filter(
    (id) => !Object.hasOwn(ledger.nodes, id),
  );
  const checks = records.checkpoints.filter((check) =>
    covers(check, row, version, ledger.revision),
  );
  const last = checks.at(-1);
  const stale = records.checkpoints.some((check) =>
    check.requirement_ids.includes(row.id),
  );
  const open_unknowns = records.unknowns
    .filter(
      (unknown) =>
        unknown.requirement_ids.includes(row.id) &&
        questionStatus(unknown, ledger.revision, version) !== "resolved",
    )
    .map((unknown) => unknown.id);
  let status: string = "missing_checkpoint";
  if (row.disposition !== "required") status = row.disposition;
  else if (missing_nodes.length || row.node_ids.length === 0)
    status = "missing_links";
  else if (open_unknowns.length) status = "open_unknowns";
  else if (last !== undefined)
    status =
      last.outcome !== "passed"
        ? last.outcome
        : `${last.execution}_pass_recorded`;
  else if (stale) status = "stale_checkpoint";
  return {
    ...row,
    status,
    missing_nodes,
    open_unknowns,
    checkpoints: checks.map((check) => check.id),
  };
};
