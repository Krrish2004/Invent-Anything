import { describe, expect, it } from "vitest";

import { bootRunnerCommand } from "./inventionBootTestCommand.js";
import {
  TEST_RUNNER_PREFIXES,
  unsafeTestCommandReason,
} from "./inventionTestCommandGuard.js";

const SUBJECT = '["node","bin/run-compiled.mjs"]';
const ORACLE = '["node","bin/interpret.mjs"]';
const DIFF = ["/usr/bin/node", "/opt/rea/scripts/ia.mjs", "invention-diff"];

// The two test commands the planner gave the corpus leaf of compiler run 2, as its event log
// holds them (ia-archive/v17-acceptance/compiler-2/.ia/events.jsonl).
const ARCHIVED_SHELL = [
  "sh",
  "-c",
  "test $(ls corpus/a*.tiny | wc -l) -eq 15 && ! awk 'NF{n[FILENAME]++} END{for(f in n) if(n[f]>=60) exit 1}' corpus/a*.tiny",
];
const ARCHIVED_NODE = [
  "node",
  "-e",
  "const fs=require('fs');for(let i=1;i<=15;i++){const f='corpus/a'+String(i).padStart(2,'0')+'.tiny';const s=fs.readFileSync(f,'utf8');const n=s.split('\\n').filter(l=>l.trim()!=='').length;if(n===0||n>60)throw new Error(f+' has '+n+' non-blank lines');}console.log('ok: 15 files');",
];

const inline = (program: string, flag: string): string =>
  `test_command runs an inline script (${program} ${flag}); write the check as a test file that the workspace's runner runs, or as a ia invention-diff run, so that it is code a leaf owns and a builder can run`;

const shell = (program: string): string =>
  `test_command runs a shell script (${program} -c); only test runner commands joined by && are allowed there; put any other check in a test file`;

/** The reason for a command given as its words. */
const reason = (...command: string[]): string | undefined =>
  unsafeTestCommandReason(command);

/** The reason for a script given to `sh -c`. */
const chain = (script: string): string | undefined =>
  unsafeTestCommandReason(["sh", "-c", script]);

describe("unsafeTestCommandReason on an inline script", () => {
  it("refuses the node -e file count of compiler run 2", () => {
    expect(unsafeTestCommandReason(ARCHIVED_NODE)).toBe(
      "test_command runs an inline script (node -e); write the check as a test file that the workspace's runner runs, or as a ia invention-diff run, so that it is code a leaf owns and a builder can run",
    );
  });

  it("refuses every program with each of its inline flags", () => {
    const cases = [
      ["node", "-e"],
      ["node", "--eval"],
      ["node", "-p"],
      ["node", "--print"],
      ["node", "-pe"],
      ["nodejs", "-e"],
      ["bun", "-e"],
      ["deno", "--print"],
      ["python", "-c"],
      ["python3", "-c"],
      ["perl", "-e"],
      ["ruby", "-e"],
    ];
    for (const [program = "", flag = ""] of cases) {
      expect(reason(program, flag, "0")).toBe(inline(program, flag));
    }
  });

  it("reads a long flag with its value after an equals sign", () => {
    expect(reason("node", "--eval=0")).toBe(inline("node", "--eval"));
    expect(reason("bun", "--print=1")).toBe(inline("bun", "--print"));
    expect(reason("node", "--evaluate=0")).toBeUndefined();
  });

  it("finds the flag wherever it stands among the words", () => {
    const typed = ["node", "--input-type=module", "-e", "0"];
    expect(unsafeTestCommandReason(typed)).toBe(inline("node", "-e"));
    expect(reason("node", "--test", "-p", "1")).toBe(inline("node", "-p"));
  });

  it("names the program by the last segment of its path", () => {
    expect(reason("/usr/bin/node", "-e", "0")).toBe(inline("node", "-e"));
    expect(reason("/bin/python3", "-c", "0")).toBe(inline("python3", "-c"));
    expect(reason("tools/node/run.sh", "-e", "0")).toBeUndefined();
  });

  it("leaves the words after python's -m to the module", () => {
    const pytest = ["python3", "-m", "pytest", "-c", "pytest.ini"];
    expect(unsafeTestCommandReason(pytest)).toBeUndefined();
    const early = ["python", "-B", "-c", "pass", "-m", "pytest"];
    expect(unsafeTestCommandReason(early)).toBe(inline("python", "-c"));
  });

  it("accepts the same programs when they run a file", () => {
    const commands = [
      ["node", "--test", "test/a.test.mjs"],
      ["node", "scripts/probe-server.mjs"],
      ["python", "-m", "pytest", "tests/test_a.py"],
      ["perl", "t/run.pl"],
      ["ruby", "test/a_test.rb"],
      ["deno", "test"],
      ["bun", "test"],
    ];
    for (const command of commands) {
      expect(unsafeTestCommandReason(command)).toBeUndefined();
    }
  });

  it("takes the same flags of another program for no inline script", () => {
    const commands = [
      ["make", "-e", "test"],
      ["npm", "test", "--", "-p"],
      ["cc", "-c", "src/a.c"],
      ["grep", "-c", "ok", "out.txt"],
    ];
    for (const command of commands) {
      expect(unsafeTestCommandReason(command)).toBeUndefined();
    }
  });
});

describe("unsafeTestCommandReason on a shell script", () => {
  it("refuses the awk check of compiler run 2", () => {
    expect(unsafeTestCommandReason(ARCHIVED_SHELL)).toBe(
      "test_command runs a shell script (sh -c); only test runner commands joined by && are allowed there; put any other check in a test file",
    );
  });

  it("accepts the chain of the clib run", () => {
    const script =
      "make test TESTS=tests/test_ring_bulk.c && make test TESTS=tests/test_e2e.c";
    expect(chain(script)).toBeUndefined();
  });

  it("accepts each runner alone, with more words, and all in one chain", () => {
    for (const prefix of TEST_RUNNER_PREFIXES) {
      expect(chain(prefix)).toBeUndefined();
      expect(chain(`  ${prefix} tests/a  `)).toBeUndefined();
    }
    expect(chain(TEST_RUNNER_PREFIXES.join(" && "))).toBeUndefined();
    expect(chain(TEST_RUNNER_PREFIXES.join("&&"))).toBeUndefined();
  });

  it("refuses another script whatever the shell", () => {
    for (const program of ["sh", "bash", "dash", "zsh"]) {
      expect(reason(program, "-c", "echo ok")).toBe(shell(program));
      expect(reason(`/bin/${program}`, "-c", "ls")).toBe(shell(program));
    }
  });

  it("accepts a shell that runs a script file", () => {
    expect(reason("sh", "tests/run.sh")).toBeUndefined();
    expect(reason("bash", "-e", "scripts/x.sh", "-arch")).toBeUndefined();
    expect(reason("sh")).toBeUndefined();
  });

  it("refuses an empty script and a script that is not given", () => {
    expect(reason("sh", "-c", "")).toBe(shell("sh"));
    expect(reason("sh", "-c", "  ")).toBe(shell("sh"));
    expect(reason("sh", "-c")).toBe(shell("sh"));
  });

  it("refuses a part that only starts like a runner", () => {
    const scripts = [
      "make tests",
      "make testing TESTS=tests/test_x.c",
      "make",
      "npm testx",
      "node --tests test/a.test.mjs",
      "node test/a.test.mjs",
      "python -m pytests",
      "make test && make bootx",
    ];
    for (const script of scripts) {
      expect(chain(script), script).toBe(shell("sh"));
    }
  });

  it("refuses every other way to join or redirect commands", () => {
    const scripts = [
      "make test; make boot",
      "make test | tee log.txt",
      "make test || true",
      "make test `ls tests`",
      "make test TESTS=$(ls tests)",
      "! make test",
      "make test > log.txt",
      "make test < input.txt",
      "make test\nmake boot",
      "make test & make boot",
      "make test &",
      "make test &&& make boot",
      "make test && ",
      "&& make test",
    ];
    for (const script of scripts) {
      expect(chain(script), script).toBe(shell("sh"));
    }
  });

  it("refuses a runner that is not the first word of its part", () => {
    const scripts = [
      "env CI=1 make test",
      "CI=1 make test",
      "exec make test",
      "(make test)",
      "cd tests && make test",
    ];
    for (const script of scripts) {
      expect(chain(script), script).toBe(shell("sh"));
    }
  });

  it("takes a word in single quotes without its quotes", () => {
    const quoted = "'make' 'test' TESTS=tests/a.c && make 'boot' 'TEST=x'";
    expect(chain(quoted)).toBeUndefined();
    expect(chain("make test 'tests/test it.c' && make boot")).toBeUndefined();
    expect(chain("'make test'")).toBe(shell("sh"));
    expect(chain('"make" test')).toBe(shell("sh"));
  });

  it("accepts the chains IA writes for boot tests", () => {
    const tests = ["tests/test it.c", "tests/boot_a.c", "tests/boot_b.c"];
    const command = bootRunnerCommand(["make", "test"], tests, true) ?? [];
    expect(command.slice(0, 2)).toEqual(["sh", "-c"]);
    expect(command[2]).toContain("'tests/test it.c' && make boot TEST=a");
    expect(unsafeTestCommandReason(command)).toBeUndefined();
  });

  it("reads -c in a group of short options and behind other options", () => {
    expect(reason("bash", "-lc", "echo ok")).toBe(shell("bash"));
    expect(reason("sh", "-ec", "make test && make boot")).toBeUndefined();
    const strict = ["bash", "-euo", "pipefail", "-c", "make test | cat"];
    expect(unsafeTestCommandReason(strict)).toBe(shell("bash"));
    expect(reason("bash", "--norc", "-c", "make test")).toBeUndefined();
    expect(reason("sh", "-e", "tests/run.sh")).toBeUndefined();
  });

  it("refuses a runner command that carries an inline script", () => {
    expect(chain("node --test -e 0")).toBe(shell("sh"));
    expect(chain("make test && node --test '--eval=0'")).toBe(shell("sh"));
    expect(chain("python -m pytest -c pytest.ini tests")).toBeUndefined();
  });
});

describe("TEST_RUNNER_PREFIXES", () => {
  it("lists the commands a builder may run", () => {
    expect(TEST_RUNNER_PREFIXES).toEqual([
      "npm test",
      "npx vitest",
      "node --test",
      "python -m pytest",
      "python3 -m pytest",
      "go test",
      "cargo test",
      "make test",
      "make boot",
    ]);
  });
});

describe("unsafeTestCommandReason on the other commands", () => {
  it("accepts the runner commands a planner writes word by word", () => {
    const commands = [
      ["make", "test", "TESTS=tests/test_x.c"],
      ["make", "boot", "TEST=x"],
      ["npm", "test", "--", "test/a.test.mjs"],
      ["node", "--test", "test/a.test.mjs"],
      ["npx", "vitest", "run", "src/a.test.ts"],
      ["go", "test", "./..."],
      ["cargo", "test"],
      ["./run-tests.sh"],
      ["qemu-system-x86_64", "-kernel", "build/kernel.bin"],
      [],
    ];
    for (const command of commands) {
      expect(unsafeTestCommandReason(command)).toBeUndefined();
    }
  });

  it("accepts a correct invention-diff command", () => {
    const options = ["--subject", SUBJECT, "--oracle", ORACLE];
    const command = [...DIFF, ...options, "--corpus", "corpus/*.tiny"];
    expect(unsafeTestCommandReason(command)).toBeUndefined();
  });

  it("gives the problem of an invention-diff command that cannot fail", () => {
    const same = ["--subject", SUBJECT, "--oracle", SUBJECT];
    const command = [...DIFF, ...same, "--corpus", "corpus/*.tiny"];
    expect(unsafeTestCommandReason(command)).toBe(
      "test_command compares a command with itself (--subject equals --oracle), so it can never fail",
    );
    expect(unsafeTestCommandReason([...DIFF, ...same])).toBe(
      "test_command runs invention-diff without --corpus",
    );
  });

  it("lets the first rule that matches decide", () => {
    const both = ["node", "-e", "0", "invention-diff"];
    expect(unsafeTestCommandReason(both)).toBe(inline("node", "-e"));
    expect(chain("node scripts/ia.mjs invention-diff")).toBe(shell("sh"));
    expect(chain("make test TESTS=tests/invention-diff")).toBeUndefined();
  });

  it("reads words of the greatest length a test_command may hold", () => {
    const long = "a".repeat(4086);
    const deep = `${"/".repeat(4090)}node`;
    expect(chain(`make test ${long}`)).toBeUndefined();
    expect(chain(`${long} && make test`)).toBe(shell("sh"));
    expect(chain("&".repeat(4096))).toBe(shell("sh"));
    expect(chain(" ".repeat(4096))).toBe(shell("sh"));
    expect(chain("'".repeat(4096))).toBe(shell("sh"));
    expect(reason("node", `--eval${long}`)).toBeUndefined();
    expect(reason(deep, "-e", "0")).toBe(inline("node", "-e"));
  });
});
