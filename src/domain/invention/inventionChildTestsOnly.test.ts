import { describe, expect, it } from "vitest";

import {
  childTestsOnlyGaps,
  childTestsOnlySplits,
} from "./inventionChildTestsOnly.js";
import type {
  InventionBuild,
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";

const leaf = (files: string[]): InventionDecision => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on: [],
  files,
});
const split = (test_command?: string[]): InventionDecision => ({
  kind: "split",
  glue: "g",
  integration: "tests",
  ...(test_command !== undefined && { test_command }),
});
const recorded = (path: string) => ({ path, sha256: "0".repeat(64), loc: 1 });
const built = (
  files: string[],
  test_files: string[],
  test_command: string[] = ["npm", "test"],
): InventionBuild => ({
  build_id: 1,
  passed: true,
  attempts: 1,
  files: files.map(recorded),
  test_files: test_files.map(recorded),
  loc: 1,
  test_command,
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids: [],
});
const node = (
  node_id: string,
  decision: InventionDecision,
  build: InventionBuild | null = null,
) =>
  ({
    node_id,
    title: node_id,
    goal: "g",
    knowledge: null,
    decision,
    build,
  }) as InventionNode;
const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});
const children = [
  node("1.1", leaf(["src/a.mjs", "test/a.test.mjs"])),
  node("1.2", leaf(["src/b.mjs", "test/b.test.mjs"])),
];
/** The reported splits of the tree with this root over the given parts. */
const reportedOf = (root: InventionNode, parts: InventionNode[] = children) =>
  childTestsOnlySplits(ledgerOf(root, ...parts));
/** The same for a root split with integration tests and this test command. */
const reported = (command?: string[], parts?: InventionNode[]) =>
  reportedOf(node("1", split(command)), parts);

describe("childTestsOnlySplits", () => {
  it("reports a split whose command names only test files that its leaves planned", () => {
    const ledger = ledgerOf(
      node(
        "1",
        split(["npm", "test", "--", "test/a.test.mjs", "./test/b.test.mjs"]),
      ),
      ...children,
    );
    expect(childTestsOnlySplits(ledger)).toEqual(["1"]);
    expect(childTestsOnlyGaps(ledger)).toEqual([
      "Split 1's integration test only reruns its children's own tests, so it checks nothing new; give it a test that runs its parts together.",
    ]);
  });

  it("does not report a split with its own test file", () => {
    const own = ["node", "--test", "test/a.test.mjs", "test/all.test.mjs"];
    expect(reported(own)).toEqual([]);
  });

  it("does not report an integration test that a leaf's build recorded", () => {
    // The v19 glue case: test/whole.test.mjs imports both parts, so discovery records it for 1.2.
    const parts = [
      node(
        "1.1",
        leaf(["lib/alpha.mjs", "lib/alpha.test.mjs"]),
        built(["lib/alpha.mjs"], ["lib/alpha.test.mjs"]),
      ),
      node(
        "1.2",
        leaf(["lib/beta.mjs", "lib/beta.test.mjs"]),
        built(["lib/beta.mjs"], ["lib/beta.test.mjs", "test/whole.test.mjs"]),
      ),
    ];
    const whole = ["node", "--test", "test/whole.test.mjs"];
    expect(reported(whole, parts)).toEqual([]);
  });

  it("reports a recorded test that is colocated with its leaf's source", () => {
    // The recorded source is no planned file, and the recorded paths start with `./`.
    const parts = [
      node(
        "1.1",
        leaf(["lib/index.mjs"]),
        built(["./lib/alpha.mjs"], ["./lib/alpha.test.mjs"]),
      ),
      node("1.2", leaf(["lib/beta.mjs", "lib/beta.test.mjs"])),
    ];
    const alphaTest = ["node", "--test", "lib/alpha.test.mjs"];
    expect(reported(alphaTest, parts)).toEqual(["1"]);
  });

  it("does not report a command that runs a program its leaves built", () => {
    const parts = [
      node(
        "1.1",
        leaf(["bin/cli.mjs", "bin/cli.test.mjs"]),
        built(["bin/cli.mjs"], ["bin/cli.test.mjs"]),
      ),
      node("1.2", leaf(["src/b.mjs", "test/b.test.mjs"])),
    ];
    for (const command of [
      ["node", "bin/cli.mjs"],
      ["node", "bin/cli.mjs", "test/b.test.mjs"],
    ])
      expect(reported(command, parts)).toEqual([]);
  });

  it("does not report invention-diff, a command naming no file, or a missing command", () => {
    for (const command of [
      ["rea", "invention-diff", "--subject", "test/a.test.mjs"],
      ["node", "scripts/invention-diff", "test/a.test.mjs"],
      ["make", "test"],
      undefined,
    ])
      expect(reported(command)).toEqual([]);
  });

  it("does not report a split with integration none or unset", () => {
    const command = ["npm", "test", "test/a.test.mjs"];
    const unset: InventionDecision = {
      kind: "split",
      glue: "g",
      test_command: command,
    };
    const none: InventionDecision = {
      kind: "split",
      glue: "g",
      integration: "none",
      test_command: command,
    };
    for (const decision of [unset, none])
      expect(reportedOf(node("1", decision))).toEqual([]);
  });

  it("reads the recorded build's command when the split decided none", () => {
    const rerun = ["node", "--test", "test/a.test.mjs", "test/b.test.mjs"];
    const recordedOnly = node("1", split(), built([], [], rerun));
    expect(reportedOf(recordedOnly)).toEqual(["1"]);
  });

  it("reads the command the recorded build ran before the decided one", () => {
    // The recorded build's command is the one IA reruns, so it is read first.
    const rerun = ["node", "--test", "test/a.test.mjs", "test/b.test.mjs"];
    const whole = ["node", "--test", "test/whole.test.mjs"];
    const ranRerun = node("1", split(whole), built([], [], rerun));
    expect(reportedOf(ranRerun)).toEqual(["1"]);
    const ranWhole = node("1", split(rerun), built([], [], whole));
    expect(reportedOf(ranWhole)).toEqual([]);
  });

  it("looks at every leaf below a split, also below a split under it", () => {
    const outer = ["npm", "test", "test/a.test.mjs", "test/c.test.mjs"];
    const tree = (inner: string[]) =>
      ledgerOf(
        node("1.2", split(inner)),
        node("1.2.1", leaf(["src/b.mjs", "test/b.test.mjs"])),
        node("1.2.2", leaf(["src/c.mjs", "test/c.test.mjs"])),
        node("1.1", leaf(["src/a.mjs", "test/a.test.mjs"])),
        node("1", split(outer)),
      );
    const ofLeafBelow = tree(["npm", "test", "test/b.test.mjs"]);
    expect(childTestsOnlySplits(ofLeafBelow)).toEqual(["1", "1.2"]);
    // test/a.test.mjs belongs to leaf 1.1, which is not under split 1.2.
    const ofLeafBeside = tree(["npm", "test", "test/a.test.mjs"]);
    expect(childTestsOnlySplits(ofLeafBeside)).toEqual(["1"]);
  });
});

describe("childTestsOnlySplits in C and kernel workspaces", () => {
  const cParts = [
    node("1.1", leaf(["src/a.c", "src/a.h", "tests/test_a.c"])),
    node("1.2", leaf(["src/b.c"]), built(["src/b.c"], ["tests/test_b.c"])),
  ];
  const kernelParts = [
    node("1.1", leaf(["arch/serial.c", "tests/boot_serial.c"])),
    node(
      "1.2",
      leaf(["arch/timer.c", "src/kmain.c"]),
      built(["arch/timer.c"], ["tests/boot_timer.c"]),
    ),
  ];

  it("opens a NAME=value argument, so TESTS= of a leaf's own test is reported", () => {
    for (const command of [
      ["make", "test", "TESTS=tests/test_a.c"],
      ["make", "test", "TESTS=tests/test_a.c ./tests/test_b.c"],
      ["make", "test", "tests/test_a.c", "tests/test_b.c"],
    ])
      expect(reported(command, cParts)).toEqual(["1"]);
    const mixed = ["make", "test", "TESTS=tests/test_a.c tests/test_all.c"];
    expect(reported(mixed, cParts)).toEqual([]);
    // A folder is not judged: the tests it holds are not known.
    const folder = ["make", "test", "tests/test_a.c", "tests/whole"];
    expect(reported(folder, cParts)).toEqual([]);
  });

  it("reports make boot TEST=<name> of a leaf's own boot test", () => {
    for (const command of [
      ["make", "boot", "TEST=serial"],
      ["make", "boot", "BOOT_TIMEOUT=60", "TEST=timer"],
    ])
      expect(reported(command, kernelParts)).toEqual(["1"]);
    // No leaf owns tests/boot_whole.c: it is the split's own boot test.
    const whole = ["make", "boot", "TEST=whole"];
    expect(reported(whole, kernelParts)).toEqual([]);
  });

  it("does not report plain make boot or make test", () => {
    for (const command of [
      ["make", "boot"],
      ["make", "test"],
    ])
      expect(reported(command, kernelParts)).toEqual([]);
  });
});

describe("childTestsOnlySplits on path words, end-to-end files and order", () => {
  it("does not judge a command with a folder or an extensionless path word", () => {
    for (const command of [
      ["npx", "vitest", "run", "test/a.test.mjs", "test/whole/"],
      ["python3", "-m", "pytest", "test/a.test.mjs", "tests/integration"],
      ["make", "test", "TESTS=test/a.test.mjs tests/whole"],
      ["node", "scripts/run", "test/a.test.mjs"],
    ])
      expect(reported(command)).toEqual([]);
  });

  it("still judges a command whose program is a path", () => {
    for (const command of [
      ["/usr/bin/node", "--test", "test/a.test.mjs", "test/b.test.mjs"],
      ["./node_modules/.bin/vitest", "run", "test/a.test.mjs"],
    ])
      expect(reported(command)).toEqual(["1"]);
  });

  it("reads a file::test or file:line word as its file", () => {
    const parts = [
      node("1.1", leaf(["src/a.py", "tests/test_a.py"])),
      node("1.2", leaf(["src/b.py", "tests/test_b.py"])),
    ];
    for (const command of [
      ["pytest", "tests/test_a.py::test_x"],
      ["pytest", "tests/test_a.py::TestA::test_x", "./tests/test_b.py:12"],
    ])
      expect(reported(command, parts)).toEqual(["1"]);
    // tests/test_all.py is no leaf's own test: the split runs a test of its own.
    const other = ["pytest", "tests/test_a.py", "tests/test_all.py::test_x"];
    expect(reported(other, parts)).toEqual([]);
  });

  it("does not report a command that names an end-to-end test file", () => {
    // A split plans no files, so a leaf plans the end-to-end test the split runs.
    const parts = [
      node("1.1", leaf(["src/a.mjs", "test/a.test.mjs"])),
      node(
        "1.2",
        leaf(["src/cli.mjs", "test/e2e.test.mjs", "tests/test_e2e.c"]),
      ),
    ];
    for (const command of [
      ["node", "--test", "test/e2e.test.mjs"],
      ["node", "--test", "test/a.test.mjs", "test/e2e.test.mjs"],
      ["make", "test", "TESTS=tests/test_e2e.c"],
    ])
      expect(reported(command, parts)).toEqual([]);
    // Without the end-to-end file the same split only reruns a child's test.
    const unit = ["node", "--test", "test/a.test.mjs"];
    expect(reported(unit, parts)).toEqual(["1"]);
  });

  it("sorts the reported ids", () => {
    // Split 1.2 is stored before split 1.1, so the stored order is not the sorted one.
    const ledger = ledgerOf(
      node("1.2", split(["npm", "test", "test/c.test.mjs"])),
      node("1.2.1", leaf(["src/c.mjs", "test/c.test.mjs"])),
      node("1.2.2", leaf(["src/d.mjs", "test/d.test.mjs"])),
      node("1.1", split(["npm", "test", "test/a.test.mjs"])),
      node("1.1.1", leaf(["src/a.mjs", "test/a.test.mjs"])),
      node("1.1.2", leaf(["src/b.mjs", "test/b.test.mjs"])),
      node("1", split()),
    );
    expect(childTestsOnlySplits(ledger)).toEqual(["1.1", "1.2"]);
  });
});
