/**
 * Generates the golden invention event logs and their expected ledgers.
 *
 * Run ONCE, by hand, from the repo root:
 *
 *   npx tsx tests/fixtures/invention/golden/generate.ts
 *   npx oxfmt tests/fixtures/invention/golden
 *
 * Do not re-run it to make a failing golden test pass: that would hide a
 * replay-compatibility break. Regenerate only to ADD a new log, then commit
 * the new files and leave the old ones untouched.
 *
 * Each event is written in the exact shape the named version wrote it, for
 * example an insert with no `integration` field is a pre-v5 insert.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decisionInputOf } from "../../../../src/domain/invention/inventionDecideRequest.js";
import {
  inventionEventSchema,
  replayInventionEvents,
} from "../../../../src/domain/invention/inventionEvents.js";
import type { InventionEvent } from "../../../../src/domain/invention/inventionEvents.js";
import type { InventionLedger } from "../../../../src/domain/invention/inventionLedger.js";
import { applyInventionCommand } from "../../../../src/domain/invention/inventionMethod.js";
import { startInvention } from "../../../../src/domain/invention/inventionUnderstanding.js";

type Command = InventionEvent["command"];
type Recorded = Exclude<Command, { kind: "start" }>;

const here = dirname(fileURLToPath(import.meta.url));
const START = Date.parse("2026-01-01T00:00:00Z");
const sources = [{ basis: "observed" as const, reference: "golden" }];
const knowledge = {
  what_it_is: "A part",
  what_it_does: "Does a thing",
  sources,
};
const file = (path: string, seed: string) => ({
  path,
  sha256: seed.repeat(64),
  loc: 10,
});
const build = (path: string, seed: string, extra: object = {}) => ({
  passed: true,
  files: [file(path, seed)],
  test_files: [file(path.replace(".ts", ".test.ts"), seed)],
  test_command: ["npm", "test"],
  exit_code: 0,
  duration_ms: 5,
  ...extra,
});
const leaf = {
  kind: "buildable" as const,
  interface: "export const f: () => void",
  approach: "Direct",
  test_plan: "One case",
  estimated_loc: 20,
  depends_on: [],
};
const split = (glue: string) => ({
  kind: "split" as const,
  glue,
  children: [
    { title: "Left part", goal: "Do the left" },
    { title: "Right part", goal: "Do the right" },
  ],
});
const know = (node_id: string): Recorded => ({
  kind: "record_knowledge",
  node_id,
  knowledge,
});
const decide = (node_id: string, decision: object): Recorded =>
  ({ kind: "decide", node_id, decision }) as Recorded;
const built = (node_id: string, outcome: object): Recorded =>
  ({ kind: "record_build", node_id, outcome }) as Recorded;
const twoLeaves = (): Recorded[] => [
  know("1"),
  decide("1", split("Joins the parts")),
  know("1.1"),
  decide("1.1", leaf),
  know("1.2"),
  decide("1.2", leaf),
];

/** Apply each command with the current domain and log it, timestamped at one second apart. */
const record = (name: string, goal: string, commands: Recorded[]) => {
  let ledger: InventionLedger = startInvention(name, goal);
  const events: InventionEvent[] = [
    {
      revision: 1,
      at: new Date(START).toISOString(),
      operation: "start_invention",
      command: { kind: "start", name, goal },
    },
  ];
  for (const command of commands) {
    const domain =
      command.kind === "decide"
        ? { ...command, decision: decisionInputOf(command.decision) }
        : command;
    const applied = applyInventionCommand(ledger, domain);
    if (!applied.ok) throw new Error(`${name}: ${applied.error.message}`);
    ledger = applied.value;
    events.push({
      revision: ledger.revision,
      at: new Date(START + events.length * 1000).toISOString(),
      operation: command.kind,
      command,
    });
  }
  const parsed = events.map((event) => inventionEventSchema.parse(event));
  const replayed = replayInventionEvents(parsed);
  if (!replayed.ok) throw new Error(replayed.error);
  writeFileSync(
    join(here, `${name}.jsonl`),
    parsed.map((event) => JSON.stringify(event)).join("\n") + "\n",
  );
  writeFileSync(
    join(here, `${name}.ledger.json`),
    JSON.stringify(replayed.value, null, 2) + "\n",
  );
};

record("basic", "A small two-part unit", [
  ...twoLeaves(),
  built("1.1", build("src/left.ts", "a")),
  built("1.2", build("src/right.ts", "b")),
]);

record("reshape", "Regroup, swap and reopen", [
  ...twoLeaves(),
  built("1.1", build("src/left.ts", "a")),
  decide("1", {
    kind: "regroup",
    title: "Merged part",
    goal: "Left and right merged",
    glue: "Joins merged and third",
    what_it_is: "A merged part",
    what_it_does: "Does both",
    sources,
    second: { title: "Third part", goal: "Do the third" },
  }),
  decide("1.1", { kind: "swap", with: "1.2" }),
  decide("1.2", { kind: "reopen" }),
]);

record("growth", "Insert, build and depend", [
  ...twoLeaves(),
  built("1.1", build("src/left.ts", "a")),
  built("1.2", build("src/right.ts", "b")),
  // Pre-v5 insert: no `integration` field, so the new split needs its own build.
  {
    kind: "insert",
    anchor: "1.2",
    side: "after",
    title: "Extra part",
    goal: "Do the extra",
  },
  know("1.2.2"),
  decide("1.2.2", leaf),
  built("1.2.2", build("src/extra.ts", "c")),
  built("1.2", build("src/glue.ts", "d")),
  // v5 insert: `integration: "none"` means the split completes with its children.
  {
    kind: "insert",
    anchor: "1.1",
    side: "before",
    title: "Early part",
    goal: "Do the early",
    integration: "none",
  },
  know("1.1.1"),
  decide("1.1.1", leaf),
  { kind: "depend", node_id: "1.2.2", on: "1.1.1" },
]);

record("v5", "Integration, digests and mutation", [
  ...twoLeaves(),
  decide("1", { kind: "integration", integration: "none" }),
  built(
    "1.1",
    build("src/left.ts", "a", {
      interface_digest: "e".repeat(64),
      mutation: { mutants: 10, killed: 9 },
    }),
  ),
  built(
    "1.2",
    build("src/right.ts", "b", {
      interface_digest: "f".repeat(64),
      mutation: { mutants: 12, killed: 10, ignored: 1 },
    }),
  ),
]);

const manyTests = Array.from({ length: 100 }, (_, i) =>
  file(`tests/t${i}.test.ts`, "d"),
);
record("v6", "Reuse, mount and many tests", [
  ...twoLeaves(),
  decide("1", { kind: "integration", integration: "none" }),
  built("1.1", build("src/left.ts", "a", { reused_from: "c".repeat(64) })),
  built(
    "1.2",
    build("src/right.ts", "b", {
      mounted_from: { workspace: "/other/repo", node_id: "1.2" },
      test_files: manyTests,
      test_command: ["npm", "test", "--", ...manyTests.map((f) => f.path)],
    }),
  ),
]);

record("v7", "Existing package leaf and its pin", [
  ...twoLeaves().slice(0, 4),
  know("1.2"),
  decide("1.2", {
    kind: "buildable",
    interface: "export const z: unknown",
    approach: "Use the pinned package",
    test_plan: "None, it is pinned",
    estimated_loc: 1,
    depends_on: [],
    existing: {
      source: {
        kind: "package",
        ecosystem: "npm",
        name: "zod",
        version: "4.1.0",
      },
      license: "MIT",
    },
  }),
  built("1.1", build("src/left.ts", "a")),
  built("1.2", {
    passed: true,
    files: [],
    test_files: [],
    test_command: ["ia-pin", "package", "zod", "4.1.0"],
    exit_code: 0,
    duration_ms: 3,
    interface_digest: "9".repeat(64),
    pin: {
      digest: "9".repeat(64),
      detail: "package-lock.json entry zod 4.1.0",
    },
  }),
]);

record("v8", "Node test commands on a buildable and a split", [
  know("1"),
  decide("1", {
    ...split("Joins the parts"),
    integration: "tests",
    test_command: ["qemu-system-x86_64", "-kernel", "build/kernel.bin"],
  }),
  know("1.1"),
  decide("1.1", {
    ...leaf,
    test_command: ["node", "scripts/probe-server.mjs"],
  }),
  know("1.2"),
  decide("1.2", leaf),
  built("1.1", {
    ...build("src/server.ts", "a"),
    test_files: [],
    test_command: ["node", "scripts/probe-server.mjs"],
  }),
  built("1.2", build("src/right.ts", "b")),
  built("1", {
    ...build("src/boot.ts", "c"),
    test_files: [],
    test_command: ["qemu-system-x86_64", "-kernel", "build/kernel.bin"],
  }),
]);
