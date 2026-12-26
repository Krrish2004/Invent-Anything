import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** What the fake planner does differently from the happy path. */
export interface FakeClaudeOptions {
  /** Title of a node whose first planning attempt gets an invalid decision (estimated_loc 500). */
  readonly refuseFirstFor?: string;
  /** `estimated_loc` per leaf title (default 20). */
  readonly locByTitle?: Readonly<Record<string, number>>;
  /** A builder started with `--model <this>` writes nothing and exits 1 with an error envelope and its cost. */
  readonly failBuilderModel?: string;
  /** With `failBuilderModel`, only a builder whose node title is this fails; others on that model pass. */
  readonly failBuilderModelFor?: string;
  /** Every planned leaf also lists `src/<slug>.test.mjs` among its planned `files`. */
  readonly plannedTests?: boolean;
  /** A planner started with `--model <this>` exits 1 without an answer. */
  readonly failPlannerModel?: string;
  /** A planner exits 1 before printing anything (claude died before answering). */
  readonly crashPlanner?: boolean;
  /** Title of a leaf whose first planning attempt carries `test_command: ["node","--test","test/"]`; the retry lists the test file. */
  readonly nodeDirectoryCommandFor?: string;
  /** Title of a leaf whose first planning attempt plans only `test/x.test.mjs`; the retry plans normal files. */
  readonly testOnlyFirstFor?: string;
  /** Title of a leaf whose first planning attempt names `src/<slug of this>.mjs` in its interface. */
  readonly namesFileOfFirstFor?: readonly [title: string, otherTitle: string];
  /** A planner answers with an `error_max_budget_usd` envelope costing this many USD. */
  readonly capHitUsd?: number;
}

/** USD the fake reports in its envelope for a planner run. */
export const FAKE_PLANNER_COST_USD = 0.25;
/** USD the fake reports in its envelope for a builder run. */
export const FAKE_BUILDER_COST_USD = 0.5;

const usageSource =
  "usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 5 }";

const plannerSource = [
  "if (CRASH_PLANNER) process.exit(1);",
  'if (CAP_HIT_USD !== undefined) { process.stdout.write(JSON.stringify({ type: "result", subtype: "error_max_budget_usd", is_error: true, errors: ["Reached maximum budget ($" + (process.argv[process.argv.indexOf("--max-budget-usd") + 1] ?? "?") + ")"], total_cost_usd: CAP_HIT_USD, duration_ms: 1, ' +
    usageSource +
    " })); process.exit(1); }",
  'const plannerModelAt = process.argv.indexOf("--model");',
  // claude answered with an error and a cost, so the run did start (not a v14 "could not start").
  'if (FAIL_PLANNER_MODEL !== undefined && plannerModelAt >= 0 && process.argv[plannerModelAt + 1] === FAIL_PLANNER_MODEL) { process.stdout.write(JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, result: "fake planner refusal", total_cost_usd: ' +
    FAKE_PLANNER_COST_USD +
    ", duration_ms: 1, " +
    usageSource +
    " })); process.exit(1); }",
  "const root = /^- Id: (\\S+)$/mu.exec(prompt)?.[1];",
  "const title = /^# Plan node [\\d.]+: (.+)$/mu.exec(prompt)?.[1]?.trim();",
  'const slug = (title ?? "").toLowerCase().replace(/[^a-z0-9]+/gu, "-");',
  'const knowledge = { what_it_is: title + " (fake)", what_it_does: "does " + title, how_it_works: "by fake planning", sources: [{ basis: "derived", reference: "fake planner" }] };',
  'const leaf = (loc) => ({ kind: "buildable", interface: "export name", approach: "write a constant", test_plan: "node:test beside the file", estimated_loc: loc, files: PLANNED_TESTS ? ["src/" + slug + ".mjs", "src/" + slug + ".test.mjs"] : ["src/" + slug + ".mjs"], depends_on: root === "1.2" ? ["1.1"] : [], ...(NODE_DIR_TITLE !== undefined && title === NODE_DIR_TITLE ? { test_command: prompt.includes("Attempt 1 refused") ? ["node", "--test", "src/" + slug + ".test.mjs"] : ["node", "--test", "test/"] } : {}) });',
  'const firstTry = !prompt.includes("Attempt 1 refused");',
  'const slugOf = (t) => t.toLowerCase().replace(/[^a-z0-9]+/gu, "-");',
  'const leafV17 = (loc) => { const base = leaf(loc); if (firstTry && TEST_ONLY_TITLE !== undefined && title === TEST_ONLY_TITLE) return { ...base, files: ["test/x.test.mjs"] }; if (firstTry && NAMES_FILE !== undefined && title === NAMES_FILE[0]) return { ...base, interface: "export name, built on src/" + slugOf(NAMES_FILE[1]) + ".mjs" }; return base; };',
  'const refuse = REFUSE_TITLE !== undefined && title === REFUSE_TITLE && !prompt.includes("Attempt 1 refused");',
  'const decision = root === "1"',
  '  ? { kind: "split", glue: "format the counts", integration: "none", children: [{ title: "Count words", goal: "count words in text" }, { title: "Format output", goal: "format the counts as a line" }] }',
  "  : leafV17(refuse ? 500 : (LOC_BY_TITLE[title] ?? 20));",
  'process.stdout.write(JSON.stringify({ result: "", total_cost_usd: ' +
    FAKE_PLANNER_COST_USD +
    ", duration_ms: 1, " +
    usageSource +
    ", structured_output: { knowledge, decision } }));",
];

const builderSource = [
  'const modelAt = process.argv.indexOf("--model");',
  // Real claude prints an error envelope with its cost when a build fails; a bare exit 1 with no
  // envelope would read as a builder that could not start (v14).
  'if (FAIL_MODEL !== undefined && modelAt >= 0 && process.argv[modelAt + 1] === FAIL_MODEL && (FAIL_MODEL_FOR === undefined || /^# Node [\\d.]+: (.+)$/mu.exec(prompt)?.[1]?.trim() === FAIL_MODEL_FOR)) { process.stdout.write(JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, result: "fake builder failure", total_cost_usd: ' +
    FAKE_BUILDER_COST_USD +
    " })); process.exit(1); }",
  "const planned = /Planned files: ([^\\n]+)/u.exec(prompt)?.[1]?.split(/,\\s*/u)[0];",
  "const name = /^# Node [\\d.]+: (.+)$/mu.exec(prompt)?.[1]?.trim();",
  'if (planned === undefined || name === undefined) { console.error("no builder brief"); process.exit(2); }',
  'const test = planned.replace(/\\.mjs$/u, ".test.mjs");',
  'const stem = planned.split("/").pop().replace(/\\.mjs$/u, "");',
  "mkdirSync(dirname(planned), { recursive: true });",
  'writeFileSync(planned, "export const name = " + JSON.stringify(name) + ";\\n");',
  "writeFileSync(test, [",
  "  'import { test } from \"node:test\";',",
  "  'import assert from \"node:assert/strict\";',",
  "  'import { name } from \"./' + stem + '.mjs\";',",
  '  \'test("name", () => assert.equal(name, \' + JSON.stringify(name) + "));",',
  '].join("\\n") + "\\n");',
  'process.stdout.write(JSON.stringify({ result: "fake claude built " + name, total_cost_usd: ' +
    FAKE_BUILDER_COST_USD +
    ", duration_ms: 1, " +
    usageSource +
    " }));",
];

/** The source of a fake `claude`: a planner when argv has --json-schema, else a builder. */
export const fakeClaudeSource = (
  argvFile: string,
  options: FakeClaudeOptions = {},
): string =>
  [
    "#!/usr/bin/env node",
    'import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";',
    'import { dirname } from "node:path";',
    `const REFUSE_TITLE = ${JSON.stringify(options.refuseFirstFor)};`,
    `const LOC_BY_TITLE = ${JSON.stringify(options.locByTitle ?? {})};`,
    `const PLANNED_TESTS = ${JSON.stringify(options.plannedTests === true)};`,
    `const NODE_DIR_TITLE = ${JSON.stringify(options.nodeDirectoryCommandFor)};`,
    `const TEST_ONLY_TITLE = ${JSON.stringify(options.testOnlyFirstFor)};`,
    `const NAMES_FILE = ${JSON.stringify(options.namesFileOfFirstFor)};`,
    `const FAIL_PLANNER_MODEL = ${JSON.stringify(options.failPlannerModel)};`,
    `const CRASH_PLANNER = ${JSON.stringify(options.crashPlanner === true)};`,
    `const CAP_HIT_USD = ${JSON.stringify(options.capHitUsd)};`,
    `const FAIL_MODEL_FOR = ${JSON.stringify(options.failBuilderModelFor)};`,
    `const FAIL_MODEL = ${JSON.stringify(options.failBuilderModel)};`,
    `appendFileSync(${JSON.stringify(argvFile)}, JSON.stringify(process.argv.slice(2)) + "\\n");`,
    'const prompt = process.argv[process.argv.indexOf("-p") + 1];',
    'if (process.argv.includes("--json-schema")) {',
    ...plannerSource,
    "} else {",
    ...builderSource,
    "}",
    "",
  ].join("\n");

/** Write the fake `claude` into `bin` and make it executable. */
export const installFakeClaude = async (
  bin: string,
  argvFile: string,
  options: FakeClaudeOptions = {},
): Promise<void> => {
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, "claude"), fakeClaudeSource(argvFile, options));
  await chmod(join(bin, "claude"), 0o755);
};

/** Run a task with `bin` first on PATH, restoring PATH afterwards. */
export const withPath = async <T>(
  bin: string,
  task: () => Promise<T>,
): Promise<T> => {
  const saved = process.env.PATH;
  process.env.PATH = `${bin}:${saved ?? ""}`;
  try {
    return await task();
  } finally {
    if (saved === undefined) delete process.env.PATH;
    else process.env.PATH = saved;
  }
};

/** Run a task with an environment variable set or removed, restoring it afterwards. */
export const withEnv = async <T>(
  name: string,
  value: string | undefined,
  task: () => Promise<T>,
): Promise<T> => {
  const saved = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try {
    return await task();
  } finally {
    if (saved === undefined) delete process.env[name];
    else process.env[name] = saved;
  }
};
