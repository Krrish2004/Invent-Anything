const MAX_LISTED = 50;

const doNotTouch = (owned: readonly string[]): string => {
  if (owned.length === 0) return "None recorded.";
  const rest = owned.length - MAX_LISTED;
  return [
    ...owned.slice(0, MAX_LISTED).map((path) => `- \`${path}\``),
    ...(rest > 0 ? [`- ... and ${rest} more`] : []),
  ].join("\n");
};

/** Markdown of the size rule, test-first rule, files not to touch and the submit JSON. */
export const briefRules = (input: {
  readonly workspace: string;
  readonly nodeId: string;
  readonly kind: "split" | "buildable";
  readonly ownedElsewhere: readonly string[];
  readonly corpusTested?: boolean;
}): string => {
  const scope =
    input.kind === "split"
      ? "This node is a split: write only its glue file and the glue's test; its children own the rest."
      : "This node is a leaf: write only the files named in its interface.";
  const submit = {
    workspace: input.workspace,
    node_id: input.nodeId,
    files: ["<implementation file, workspace-relative>"],
    test_files: ["<test file, workspace-relative>"],
    test_command: ["<test runner>", "<test file>"],
    require_red: true,
  };
  return [
    "## Rules",
    scope,
    "- Size: at most 120 non-blank lines across this node's implementation files. If it does not fit, stop and report; do not compress.",
    input.corpusTested === true
      ? "- Test first: prepare the planned corpus files and run the node's test command. Confirm it fails for the missing implementation, then implement until it passes."
      : "- Test first: write the colocated test and run it; it must fail because the implementation is missing. Only then implement, until the tests pass.",
    "- Imports: import only this node's upstream nodes. IA refuses a build that imports a file another node owns unless that node is upstream.",
    "## Files not to touch",
    doNotTouch(input.ownedElsewhere),
    "## Submit",
    "When tests pass, call `submit_invention_build` with:",
    `\`\`\`json\n${JSON.stringify(submit, null, 2)}\n\`\`\``,
  ].join("\n\n");
};
