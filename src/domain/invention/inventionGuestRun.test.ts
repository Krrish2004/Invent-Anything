import { describe, expect, it } from "vitest";

import { err, ok } from "../result.js";
import {
  GUEST_RUN_START,
  GUEST_TEST_LIMIT,
  feedGuestRun,
  guestExitResult,
  guestRunReport,
  parseGuestTests,
  type GuestRunState,
} from "./inventionGuestRun.js";

const FILE = "tests/boot_libc.tests";

const feedAll = (chunks: readonly string[]): GuestRunState =>
  chunks.reduce(feedGuestRun, GUEST_RUN_START);

/** The state after these whole serial lines. */
const after = (...lines: string[]): GuestRunState =>
  feedAll([lines.map((line) => `${line}\n`).join("")]);

const passed = (name: string) => ({ name, ok: true });

describe("feedGuestRun", () => {
  it("records ok and FAIL lines in order, with the text of a failure", () => {
    const serial =
      "boot\nTEST write ok\nTEST read FAIL got 3 bytes, wanted 4\nnoise\nTEST close ok\n";
    expect(feedAll([serial])).toStrictEqual({
      pending: "",
      results: [
        passed("write"),
        { name: "read", ok: false, text: "got 3 bytes, wanted 4" },
        passed("close"),
      ],
      exit: null,
      malformed: [],
    });
  });

  it("waits for the end of the line", () => {
    const first = feedGuestRun(GUEST_RUN_START, "TEST a o");
    expect(first.results).toEqual([]);
    expect(first.pending).toBe("TEST a o");
    const second = feedGuestRun(first, "k\nTEST b");
    expect(second.results).toEqual([passed("a")]);
    expect(second.pending).toBe("TEST b");
    expect(first.results).toEqual([]);
  });

  it("joins a line cut anywhere, even between its CR and its LF", () => {
    const serial = "x\nTEST a.b-c_1 ok\r\nTEST d FAIL no\r\nEXIT 2\r\ny\n";
    const whole = feedAll([serial]);
    expect(feedAll(Array.from(serial))).toEqual(whole);
    expect(whole.results).toEqual([
      passed("a.b-c_1"),
      { name: "d", ok: false, text: "no" },
    ]);
    expect(whole.exit).toBe(2);
    const cut = feedAll(["TEST a ok\r", "\nTEST b ok\r\nTEST", " c ok\n"]);
    expect(cut.results).toEqual(["a", "b", "c"].map(passed));
  });

  it("takes a FAIL line with no text, and drops spaces at the end of a line", () => {
    const state = after("TEST a FAIL", "TEST b FAIL ", "TEST c ok  ");
    expect(state.results).toStrictEqual([
      { name: "a", ok: false },
      { name: "b", ok: false },
      passed("c"),
    ]);
    expect(state.malformed).toEqual([]);
  });

  it("keeps a CR inside a failure text", () => {
    const state = feedAll(["TEST a FAIL one\rtwo\n"]);
    expect(state.results[0]?.text).toBe("one\rtwo");
    expect(state.malformed).toEqual([]);
  });

  it("turns a second report of a name into a failure of that name", () => {
    const twice = { name: "a", ok: false, text: "reported twice" };
    const state = after("TEST a ok", "TEST b ok", "TEST a ok");
    expect(state.results).toEqual([twice, passed("b")]);
    expect(after("TEST a FAIL x", "TEST a ok").results).toEqual([twice]);
    const thrice = after("TEST a ok", "TEST a ok", "TEST a FAIL late");
    expect(thrice.results).toEqual([twice]);
    expect(thrice.malformed).toEqual([]);
  });

  it("ignores a line that only mentions the protocol", () => {
    const state = after(
      " TEST a ok",
      "xTEST a ok",
      "test a ok",
      "TESTS a ok",
      "TEST\ta ok",
      "TEST",
      "EXIT",
      "exit 0",
      "the EXIT 0 line",
    );
    expect(state).toEqual(GUEST_RUN_START);
  });

  it("keeps a line that starts like a report and does not fit", () => {
    const lines = [
      "TEST ",
      "TEST a",
      "TEST a passed",
      "TEST a ok extra",
      "TEST a FAILED",
      "TEST bad name ok",
      "TEST a/b ok",
      `TEST ${"n".repeat(65)} ok`,
      "TEST  a ok",
      "EXIT ",
      "EXIT 256",
      "EXIT -1",
      "EXIT 1 2",
      "EXIT 0x1",
      "EXIT one",
    ];
    for (const line of lines) {
      const state = after(line);
      expect(state.malformed, line).toEqual([line]);
      expect(state.results, line).toEqual([]);
      expect(state.exit, line).toBeNull();
    }
    const longest = "n".repeat(64);
    expect(after(`TEST ${longest} ok`).results).toEqual([passed(longest)]);
  });

  it("keeps the first five such lines, each cut to 200 characters", () => {
    const lines = Array.from({ length: 7 }, (_, index) => `TEST ${index}`);
    const state = after(...lines, "TEST a ok");
    expect(state.malformed).toEqual(lines.slice(0, 5));
    expect(state.results).toEqual([passed("a")]);
    const long = after(`TEST ${"x".repeat(300)} y`);
    expect(long.malformed).toEqual([`TEST ${"x".repeat(195)}`]);
  });

  it("keeps little of an endless line and reads the line after it", () => {
    let state = GUEST_RUN_START;
    for (let round = 0; round < 50; round += 1)
      state = feedGuestRun(state, "TEST ".repeat(500));
    expect(state.pending).toHaveLength(400);
    const next = feedGuestRun(state, "\nTEST a ok\n");
    expect(next.results).toEqual([passed("a")]);
    expect(next.malformed).toHaveLength(1);
    expect(next.malformed[0]).toHaveLength(200);
    expect(next.pending).toBe("");
  });

  it("takes the first EXIT line", () => {
    expect(after("EXIT 3", "EXIT 0").exit).toBe(3);
    expect(after("EXIT 0", "EXIT 3").exit).toBe(0);
    expect(after("EXIT 255").exit).toBe(255);
    expect(after("EXIT 007 ").exit).toBe(7);
    expect(feedAll(["EXIT 0\r\n"]).exit).toBe(0);
    expect(after("EXIT 9", "EXIT nine").malformed).toEqual(["EXIT nine"]);
    expect(after("TEST a ok").exit).toBeNull();
  });
});

describe("feedGuestRun at the limit", () => {
  const count = GUEST_TEST_LIMIT + 10;
  const lines = Array.from({ length: count }, (_, i) => `TEST t${i} ok\n`);
  const state = feedAll([lines.slice(0, 300).join(""), ...lines.slice(300)]);

  it("records 512 results and keeps later reports as lines that do not fit", () => {
    expect(GUEST_TEST_LIMIT).toBe(512);
    expect(state.results).toHaveLength(GUEST_TEST_LIMIT);
    expect(state.results.at(-1)).toEqual(passed("t511"));
    expect(state.malformed).toHaveLength(5);
    expect(state.malformed[0]).toBe(
      "TEST t512 ok (past the limit of 512 guest tests)",
    );
  });

  it("fails the run, so that a report past the limit cannot hide a failure", () => {
    const report = guestRunReport(state, null);
    expect(report.passed).toBe(false);
    expect(report.failures[0]).toBe(
      "malformed guest line: TEST t512 ok (past the limit of 512 guest tests)",
    );
  });

  it("still turns a second report of a recorded name into a failure", () => {
    const next = feedGuestRun(state, "TEST t0 ok\nTEST t511 ok\n");
    expect(next.results).toHaveLength(GUEST_TEST_LIMIT);
    expect(next.results[0]).toEqual({
      name: "t0",
      ok: false,
      text: "reported twice",
    });
    expect(next.results.at(-1)?.ok).toBe(false);
    expect(next.malformed).toEqual(state.malformed);
  });

  it("passes a run of exactly 512 tests", () => {
    const full = feedAll([lines.slice(0, GUEST_TEST_LIMIT).join("")]);
    expect(full.malformed).toEqual([]);
    expect(guestRunReport(full, null).passed).toBe(true);
  });
});

describe("parseGuestTests", () => {
  it("reads one name per line and skips blank lines and comment lines", () => {
    const text =
      "# libc\nwrite.stdout\n\n  getpid \r\n\t# later\nheap-reuse_2\n";
    expect(parseGuestTests(text, FILE)).toEqual(
      ok(["write.stdout", "getpid", "heap-reuse_2"]),
    );
    expect(parseGuestTests("a", FILE)).toEqual(ok(["a"]));
  });

  it("refuses a text that is no test name, with the file and the line", () => {
    expect(parseGuestTests("a\n\nb c\n", FILE)).toEqual(
      err(
        'tests/boot_libc.tests:3: "b c" is not a test name: write one name per line, 1 to 64 letters, digits, ., _ and -',
      ),
    );
    const bad = ["a/b", "TEST a ok", "a,b", "n".repeat(65), "caf\u00e9"];
    for (const name of bad) {
      const result = parseGuestTests(`ok\n${name}\n`, FILE);
      expect(result.ok, name).toBe(false);
      if (!result.ok) expect(result.error).toContain(`${FILE}:2: "`);
    }
  });

  it("refuses a name given twice, and names the first line", () => {
    expect(parseGuestTests("a\nb\n# c\na\n", FILE)).toEqual(
      err("tests/boot_libc.tests:4: a is listed twice (first on line 1)"),
    );
  });

  it("refuses a file that names no test", () => {
    for (const text of ["", "\n\n", "# only a comment\n", "  \r\n"])
      expect(parseGuestTests(text, FILE)).toEqual(
        err("tests/boot_libc.tests: it names no test"),
      );
  });

  it("refuses more names than one run records", () => {
    const names = Array.from({ length: 513 }, (_, index) => `t${index}`);
    expect(parseGuestTests(names.join("\n"), FILE)).toEqual(
      err("tests/boot_libc.tests:513: a run records at most 512 tests"),
    );
    const full = parseGuestTests(names.slice(0, 512).join("\n"), FILE);
    expect(full.ok && full.value).toHaveLength(512);
  });

  it("reports the first bad line only", () => {
    const result = parseGuestTests("a b\na\na\n", FILE);
    expect(result.ok ? "" : result.error).toMatch(/\.tests:1: /u);
  });

  it("takes exactly the names a guest can report", () => {
    // The name grammar is written twice, for the list and for the serial line; the two must not drift.
    const names = ["a", "ok", "a.b", "x_1-b", "n".repeat(64), "n".repeat(65)];
    for (const name of [...names, "a b", "a/b", "caf\u00e9", "a:b"]) {
      const reported = after(`TEST ${name} ok`).results.length === 1;
      expect(parseGuestTests(name, FILE).ok, name).toBe(reported);
    }
    expect(parseGuestTests("a.b", FILE).ok).toBe(true);
    expect(parseGuestTests("a:b", FILE).ok).toBe(false);
  });
});

describe("guestRunReport", () => {
  it("prints one line per result and passes when every listed test is ok", () => {
    const state = after("TEST a ok", "noise", "TEST b ok");
    expect(guestRunReport(state, ["a", "b"])).toEqual({
      passed: true,
      lines: ["guest test a: ok", "guest test b: ok"],
      failures: [],
    });
  });

  it("fails on a failed, a missing and an unlisted test", () => {
    const state = after("TEST a ok", "TEST b FAIL boom", "TEST z ok");
    expect(guestRunReport(state, ["c", "a", "b"])).toEqual({
      passed: false,
      lines: [
        "guest test a: ok",
        "guest test b: FAIL boom",
        "guest test z: ok",
        "guest test c: never reported",
        "guest test z: not in the list",
      ],
      failures: [
        "guest test b: FAIL boom",
        "guest test c: never reported",
        "guest test z: not in the list",
      ],
    });
  });

  it("needs one result of any name when there is no list", () => {
    expect(guestRunReport(after("TEST a ok"), null).passed).toBe(true);
    const none = ["no guest test reported"];
    const empty = { passed: false, lines: none, failures: none };
    expect(guestRunReport(GUEST_RUN_START, null)).toEqual(empty);
    expect(guestRunReport(after("boot", "done"), null)).toEqual(empty);
    expect(guestRunReport(GUEST_RUN_START, [])).toEqual(empty);
  });

  it("names every listed test when nothing reported", () => {
    const all = ["a", "b"].map((name) => `guest test ${name}: never reported`);
    expect(guestRunReport(GUEST_RUN_START, ["a", "b"])).toEqual({
      passed: false,
      lines: all,
      failures: all,
    });
  });

  it("counts a malformed line as a failure, also beside passing tests", () => {
    const state = after("TEST a ok", "TEST b");
    const line = "malformed guest line: TEST b";
    expect(guestRunReport(state, null)).toEqual({
      passed: false,
      lines: ["guest test a: ok", line],
      failures: [line],
    });
    expect(guestRunReport(state, ["a"]).failures).toEqual([line]);
  });

  it("fails a name that reported twice, and a failure with no text", () => {
    const state = after("TEST a ok", "TEST a ok", "TEST b FAIL");
    expect(guestRunReport(state, ["a", "b"]).failures).toEqual([
      "guest test a: FAIL reported twice",
      "guest test b: FAIL",
    ]);
  });

  it("spells control characters and shows 200 characters of a failure text", () => {
    const long = "y".repeat(300);
    const state = after(
      "TEST a FAIL \u001b[31mred\tend",
      `TEST b FAIL ${long}`,
      "TEST \u0007",
    );
    expect(guestRunReport(state, null).lines).toEqual([
      "guest test a: FAIL \\x1b[31mred\tend",
      `guest test b: FAIL ${"y".repeat(200)}`,
      "malformed guest line: TEST \\x07",
    ]);
  });

  it("names eight failures and counts the rest", () => {
    const failing = (count: number): GuestRunState =>
      after(...Array.from({ length: count }, (_, i) => `TEST t${i} FAIL`));
    const report = guestRunReport(failing(12), null);
    expect(report.lines).toHaveLength(12);
    expect(report.failures).toHaveLength(9);
    expect(report.failures[7]).toBe("guest test t7: FAIL");
    expect(report.failures[8]).toBe("more guest failures: 4");
    expect(guestRunReport(failing(8), null).failures).toHaveLength(8);
    expect(guestRunReport(failing(9), null).failures.at(-1)).toBe(
      "more guest failures: 1",
    );
  });
});

describe("guestExitResult", () => {
  it("is undefined without an EXIT line", () => {
    expect(guestExitResult(GUEST_RUN_START)).toBeUndefined();
    expect(guestExitResult(after("TEST a ok", "EXIT now"))).toBeUndefined();
  });

  it("passes for code 0 and fails for any other code", () => {
    expect(guestExitResult(after("EXIT 0"))).toEqual(ok("guest exit code 0"));
    expect(guestExitResult(after("EXIT 3"))).toEqual(err("guest exit code 3"));
    expect(guestExitResult(after("EXIT 255", "EXIT 0"))).toEqual(
      err("guest exit code 255"),
    );
  });
});
