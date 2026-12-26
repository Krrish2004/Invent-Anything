import type {
  InventionVerification,
  InventionVerificationReport,
} from "./inventionVerifyReport.js";

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};
const escapeXml = (text: string): string =>
  text.replace(/[&<>"']/gu, (char) => ESCAPES[char] ?? char);

const testcase = (name: string, failure: string | undefined): string[] =>
  failure === undefined
    ? [`  <testcase name="${escapeXml(name)}"/>`]
    : [
        `  <testcase name="${escapeXml(name)}">`,
        `    <failure message="${escapeXml(failure)}"/>`,
        "  </testcase>",
      ];

/** A JUnit XML report: one digest case per built node and one for the event log replay. */
export const verificationJunit = (
  name: string,
  verification: InventionVerificationReport & {
    readonly built_nodes: readonly string[];
  },
  modifiedNodes: readonly string[],
  replay: InventionVerification["replay"],
): string => {
  const modified = new Set(modifiedNodes);
  const replayProblem =
    replay === "mismatch"
      ? "The event log does not replay to the ledger"
      : verification.problems.find((problem) =>
          problem.startsWith("The event log cannot be read"),
        );
  const cases = [
    ...verification.built_nodes.map((id) => ({
      name: `digests ${id}`,
      failure: modified.has(id)
        ? `Node ${id}'s files changed since its build`
        : undefined,
    })),
    { name: "event log replay", failure: replayProblem },
  ];
  const failures = cases.filter((c) => c.failure !== undefined).length;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuite name="${escapeXml(name)}" tests="${cases.length}" failures="${failures}">`,
    ...cases.flatMap((c) => testcase(c.name, c.failure)),
    "</testsuite>",
    "",
  ].join("\n");
};
