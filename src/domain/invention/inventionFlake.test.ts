import { describe, expect, it } from "vitest";
import {
  AnalysisInputError,
  type AnalysisInputIssue,
} from "../analysisErrorCore.js";
import { testNotRunIssue } from "./inventionDecisionFault.js";
import {
  FLAKY_TEST,
  flakyIssue,
  flakyMessage,
  isBootCommand,
  isFlakyRefusal,
  parseRepeatFile,
  repeatFileOf,
  repeatPolicyFor,
  repeatVerdict,
  type RepeatPolicy,
} from "./inventionFlake.js";

const ONCE: RepeatPolicy = { passes: 1, retries: 0 };
const THRICE: RepeatPolicy = { passes: 3, retries: 1 };
const SETTINGS = { bootRepeat: 3, retries: 1 };
const CHAIN = "make test tests/a.c && make boot TEST=irq && make boot";

describe("repeatVerdict", () => {
  it("takes one run as the verdict with one pass and no retry", () => {
    expect(repeatVerdict([true], ONCE)).toBe("pass");
    expect(repeatVerdict([false], ONCE)).toBe("fail");
  });

  it("asks again until three passes are in a row", () => {
    expect(repeatVerdict([], THRICE)).toBe("again");
    expect(repeatVerdict([true], THRICE)).toBe("again");
    expect(repeatVerdict([true, true], THRICE)).toBe("again");
    expect(repeatVerdict([true, true, true], THRICE)).toBe("pass");
  });

  it("calls a failure then a pass flaky", () => {
    const retried = { passes: 1, retries: 1 };
    expect(repeatVerdict([false], retried)).toBe("again");
    expect(repeatVerdict([false, true], retried)).toBe("flaky");
  });

  it("fails after two failures with one retry, and after three with two", () => {
    expect(repeatVerdict([false, false], THRICE)).toBe("fail");
    const patient = { passes: 1, retries: 2 };
    expect(repeatVerdict([false, false], patient)).toBe("again");
    expect(repeatVerdict([false, false, false], patient)).toBe("fail");
  });

  it("calls a pass then a failure flaky before the three passes are reached", () => {
    expect(repeatVerdict([true, false], THRICE)).toBe("flaky");
    expect(repeatVerdict([true, true, false], THRICE)).toBe("flaky");
    // A mixed history is flaky even where the counts alone would pass or fail.
    expect(repeatVerdict([true, false], ONCE)).toBe("flaky");
  });

  it("gives no verdict without a run, whatever the policy says", () => {
    const odd = [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 0.5];
    for (const value of odd) {
      const policy = { passes: value, retries: value };
      expect(repeatVerdict([], policy), String(value)).toBe("again");
      expect(repeatVerdict([true], policy), String(value)).toBe("pass");
      expect(repeatVerdict([false], policy), String(value)).toBe("fail");
    }
  });
});

describe("isBootCommand", () => {
  it("is true for make boot with and without a test", () => {
    expect(isBootCommand(["make", "boot"])).toBe(true);
    expect(isBootCommand(["make", "boot", "TEST=irq"])).toBe(true);
    expect(isBootCommand(["make", "boot", "TEST=irq", "V=1"])).toBe(true);
    expect(isBootCommand(["make", "-C", "k", "boot", "TEST=irq"])).toBe(true);
  });

  it("is true for a shell chain that holds a make boot step", () => {
    expect(isBootCommand(["sh", "-c", CHAIN])).toBe(true);
    expect(isBootCommand(["/bin/bash", "-ec", "make boot TEST=a"])).toBe(true);
    expect(isBootCommand(["sh", "-c", "make -C k boot TEST=a"])).toBe(true);
  });

  it("is true for a command that names the boot harness", () => {
    const direct = ["node", "/opt/rea/scripts/ia.mjs", "invention-boot"];
    expect(isBootCommand([...direct, "--kernel", "k.elf"])).toBe(true);
    expect(isBootCommand(["rea-invention-boot", "--kernel", "k"])).toBe(true);
    const inShell = "ia invention-boot --kernel k.elf --expect e";
    expect(isBootCommand(["sh", "-c", inShell])).toBe(true);
  });

  it("is false for host tests and other commands", () => {
    expect(isBootCommand(["make", "test"])).toBe(false);
    expect(isBootCommand(["make", "test", "tests/test_boot.c"])).toBe(false);
    expect(isBootCommand(["sh", "-c", "make test a.c && make test"])).toBe(
      false,
    );
    // The goal comes after make, and in the same command of a chain.
    expect(isBootCommand(["boot", "make"])).toBe(false);
    expect(isBootCommand(["sh", "-c", "make test && ./boot"])).toBe(false);
    expect(isBootCommand(["sh", "-c", "make test; echo boot"])).toBe(false);
    expect(isBootCommand(["npx", "vitest", "run", "boot.test.ts"])).toBe(false);
    // Only a shell reads a word as a line of commands.
    expect(isBootCommand(["echo", "make boot"])).toBe(false);
    expect(isBootCommand([])).toBe(false);
  });
});

describe("repeatPolicyFor", () => {
  it("asks a boot command for the configured passes", () => {
    expect(repeatPolicyFor(["make", "boot", "TEST=irq"], SETTINGS)).toEqual({
      passes: 3,
      retries: 1,
    });
    expect(repeatPolicyFor(["sh", "-c", CHAIN], SETTINGS).passes).toBe(3);
  });

  it("lets the repeat file of a boot test decide its passes", () => {
    const policy = repeatPolicyFor(["make", "boot", "TEST=irq"], SETTINGS, 7);
    expect(policy).toEqual({ passes: 7, retries: 1 });
    expect(repeatPolicyFor(["make", "boot"], SETTINGS, 1).passes).toBe(1);
  });

  it("retries a host test but never repeats it", () => {
    expect(repeatPolicyFor(["make", "test"], SETTINGS)).toEqual({
      passes: 1,
      retries: 1,
    });
    expect(repeatPolicyFor(["make", "test"], SETTINGS, 7).passes).toBe(1);
    const plain = repeatPolicyFor(["npm", "test"], {
      bootRepeat: 1,
      retries: 0,
    });
    expect(plain).toEqual(ONCE);
  });
});

describe("repeatFileOf", () => {
  it("names the repeat file beside the expect file of one boot test", () => {
    const named = ["make", "boot", "TEST=irq"];
    expect(repeatFileOf(named)).toBe("tests/boot_irq.repeat");
    expect(repeatFileOf(["make", "boot"])).toBe("tests/boot_kernel.repeat");
  });

  it("names no file for a chain, a host test or a make run elsewhere", () => {
    expect(repeatFileOf(["sh", "-c", CHAIN])).toBeUndefined();
    expect(repeatFileOf(["make", "test"])).toBeUndefined();
    expect(repeatFileOf(["make", "-C", "k", "boot"])).toBeUndefined();
    expect(repeatFileOf(["make", "boot", "TEST=kernel"])).toBeUndefined();
  });
});

describe("parseRepeatFile", () => {
  const parse = (text: string) => parseRepeatFile(text, "boot_irq.repeat");

  it("reads one whole number from 1 to 20", () => {
    expect(parse("5\n")).toEqual({ ok: true, value: 5 });
    expect(parse("1")).toEqual({ ok: true, value: 1 });
    expect(parse("20")).toEqual({ ok: true, value: 20 });
    expect(parse("03\r\n")).toEqual({ ok: true, value: 3 });
  });

  it("skips comments and blank lines", () => {
    const text = "# the timer interrupt races the first print\n\n  4  \n\n";
    expect(parse(text)).toEqual({ ok: true, value: 4 });
  });

  it("refuses a file with no number", () => {
    const none =
      "boot_irq.repeat: no number found: write one whole number from 1 to 20";
    expect(parse("")).toEqual({ ok: false, error: none });
    expect(parse("# 5\n\n")).toEqual({ ok: false, error: none });
  });

  it("refuses a number out of range and anything that is no whole number", () => {
    for (const bad of ["0", "21", "-1", "1.5", "3 times", "5 # passes", "x"]) {
      const result = parse(`# passes\n${bad}\n`);
      expect(result, bad).toEqual({
        ok: false,
        error: `boot_irq.repeat:2: expected one whole number from 1 to 20, the passes in a row this boot test needs, but the line is ${JSON.stringify(bad)}`,
      });
    }
    const long = parse("9".repeat(200));
    expect(!long.ok && long.error).toContain(`"${"9".repeat(80)}"`);
  });

  it("refuses a second number and says where the first one is", () => {
    expect(parse("3\n\n3\n")).toEqual({
      ok: false,
      error: "boot_irq.repeat:3: the number is given twice (first on line 1)",
    });
  });
});

describe("flakyMessage", () => {
  it("counts the passes and names the command", () => {
    const history = [true, true, false];
    expect(flakyMessage(["make", "boot", "TEST=irq"], history)).toBe(
      "The test command passed 2 of 3 runs on unchanged files, so it is flaky and IA recorded nothing: make boot TEST=irq. Find the race or the timing assumption; a rerun is not a fix.",
    );
    expect(flakyMessage(["make", "test"], [false, true])).toContain(
      "passed 1 of 2 runs",
    );
  });

  it("cuts a long command to its first 300 characters", () => {
    const files = Array.from({ length: 100 }, (_, i) => `tests/t${i}.c`);
    const message = flakyMessage(["make", "test", ...files], [false, true]);
    const shown = ["make", "test", ...files].join(" ").slice(0, 300);
    expect(message).toContain(`recorded nothing: ${shown}.... Find the race`);
    expect(message.length).toBeLessThan(500);
  });
});

describe("isFlakyRefusal", () => {
  const refusal = (issues: readonly AnalysisInputIssue[]) =>
    new AnalysisInputError("submit_invention_build", {}, issues);

  it("reads the mark from the structured issue", () => {
    expect(flakyIssue.observed.fault).toBe(FLAKY_TEST);
    expect(FLAKY_TEST).toBe("flaky_test");
    expect(isFlakyRefusal(refusal([flakyIssue]))).toBe(true);
    expect(isFlakyRefusal(refusal([testNotRunIssue, flakyIssue]))).toBe(true);
  });

  it("is false for other refusals, whatever their text says", () => {
    expect(isFlakyRefusal(refusal([testNotRunIssue]))).toBe(false);
    expect(isFlakyRefusal(refusal([]))).toBe(false);
    const worded = new AnalysisInputError("submit_invention_build", {
      userMessage: flakyMessage(["make", "test"], [false, true]),
    });
    expect(isFlakyRefusal(worded)).toBe(false);
    const other = { path: ["workspace"], reason: "invalid_value" } as const;
    const asText = refusal([{ ...other, observed: "flaky_test" }]);
    expect(isFlakyRefusal(asText)).toBe(false);
    const unmarked = refusal([{ ...other, observed: null }, other]);
    expect(isFlakyRefusal(unmarked)).toBe(false);
  });
});
