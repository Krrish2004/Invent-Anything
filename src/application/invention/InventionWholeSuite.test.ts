import { describe, expect, it, vi } from "vitest";
import { err, ok } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  runWholeSuite,
  wholeSuiteLimitation,
  wholeSuiteReport,
} from "./InventionWholeSuite.js";

const contextOf = (
  config: unknown,
  runTest: ReturnType<typeof vi.fn>,
): InventionServiceContext =>
  ({
    store: { readConfig: async () => config, read: async () => ok(null) },
    probe: { runTest },
  }) as unknown as InventionServiceContext;

const withCommand = (command: string[] | undefined) =>
  ok({ test_runner: command === undefined ? undefined : { command } });

const run = (
  output_tail: string,
  exit_code: number | null,
  timed_out = false,
) =>
  vi.fn(async () => ok({ exit_code, duration_ms: 1, timed_out, output_tail }));

describe("runWholeSuite", () => {
  it("is undefined without a runner or with an empty command, and runs nothing", async () => {
    const runTest = run("", 0);
    expect(
      await runWholeSuite(
        contextOf(withCommand(undefined), runTest),
        "/w",
        "op",
      ),
    ).toBeUndefined();
    expect(
      await runWholeSuite(contextOf(withCommand([]), runTest), "/w", "op"),
    ).toBeUndefined();
    expect(
      await runWholeSuite(
        contextOf(err({ message: "x" }), runTest),
        "/w",
        "op",
      ),
    ).toBeUndefined();
    expect(runTest).not.toHaveBeenCalled();
  });

  it("passes the command and the 300000 ms timeout and reports a pass", async () => {
    const runTest = run("all good", 0);
    const suite = await runWholeSuite(
      contextOf(withCommand(["t", "-x"]), runTest),
      "/w",
      "op",
    );
    expect(runTest).toHaveBeenCalledWith("/w", ["t", "-x"], 300_000, undefined);
    expect(suite).toEqual({
      passed: true,
      exit_code: 0,
      output_tail: "all good",
    });
  });

  it("keeps exactly the last 2000 characters of the output", async () => {
    const out = `${"a".repeat(5)}${"b".repeat(2000)}`;
    const suite = await runWholeSuite(
      contextOf(withCommand(["t"]), run(out, 1)),
      "/w",
      "op",
    );
    expect(suite?.output_tail).toBe("b".repeat(2000));
    const exact = await runWholeSuite(
      contextOf(withCommand(["t"]), run("c".repeat(2000), 1)),
      "/w",
      "op",
    );
    expect(exact?.output_tail).toBe("c".repeat(2000));
    const trimmed = await runWholeSuite(
      contextOf(withCommand(["t"]), run(`  ${"d".repeat(10)}  \n`, 1)),
      "/w",
      "op",
    );
    expect(trimmed?.output_tail).toBe("d".repeat(10));
  });

  it("fails a timed out run even at exit 0, with the note after the output", async () => {
    const suite = await runWholeSuite(
      contextOf(withCommand(["t"]), run("partial", 0, true)),
      "/w",
      "op",
    );
    expect(suite).toEqual({
      passed: false,
      exit_code: 0,
      output_tail: "partial\ntimed out after 300000 ms",
    });
  });

  it("uses the recorded test durations to extend the suite timeout", async () => {
    const runTest = run("", 0);
    const context = contextOf(
      ok({
        test_runner: { command: ["t"] },
        test_limits: {},
      }),
      runTest,
    );
    const store = {
      ...context.store,
      read: async () =>
        ok({
          nodes: { "1": { build: { passed: true, duration_ms: 250_000 } } },
        }),
    } as InventionServiceContext["store"];
    await runWholeSuite({ ...context, store }, "/w", "op");
    expect(runTest).toHaveBeenCalledWith("/w", ["t"], 1_000_000, undefined);
  });

  it("uses -1 for a missing exit code", async () => {
    const suite = await runWholeSuite(
      contextOf(withCommand(["t"]), run("o", null)),
      "/w",
      "op",
    );
    expect(suite).toEqual({ passed: false, exit_code: -1, output_tail: "o" });
  });

  it("reports a command that cannot run as exit -1 with the user message, else the message", async () => {
    const failing = (error: object) => vi.fn(async () => err(error));
    const a = await runWholeSuite(
      contextOf(
        withCommand(["t"]),
        failing({ message: "m", userMessage: "u" }),
      ),
      "/w",
      "op",
    );
    expect(a).toEqual({ passed: false, exit_code: -1, output_tail: "u" });
    const b = await runWholeSuite(
      contextOf(withCommand(["t"]), failing({ message: "m" })),
      "/w",
      "op",
    );
    expect(b).toEqual({ passed: false, exit_code: -1, output_tail: "m" });
    const long = await runWholeSuite(
      contextOf(
        withCommand(["t"]),
        failing({ message: `x${"y".repeat(2000)}` }),
      ),
      "/w",
      "op",
    );
    expect(long?.output_tail).toBe("y".repeat(2000));
  });
});

describe("whole suite report", () => {
  it("words the limitation from the exit code and the failure lines", () => {
    expect(
      wholeSuiteLimitation({
        passed: false,
        exit_code: 2,
        output_tail: "ok\nFAIL a\nnot ok b",
      }),
    ).toBe("The whole test suite failed (2): FAIL a\nnot ok b");
  });

  it("is empty when incomplete, and carries the limitation when failed", async () => {
    const runTest = run("FAIL x", 1);
    const context = contextOf(withCommand(["t"]), runTest);
    expect(
      await wholeSuiteReport(
        context,
        { workspace: "/w", complete: false },
        "op",
      ),
    ).toEqual({ fields: {}, limitations: [] });
    expect(runTest).not.toHaveBeenCalled();
    expect(
      await wholeSuiteReport(
        context,
        { workspace: "/w", complete: true },
        "op",
      ),
    ).toEqual({
      fields: {
        whole_suite: { passed: false, exit_code: 1, output_tail: "FAIL x" },
      },
      limitations: ["The whole test suite failed (1): FAIL x"],
    });
    const passing = await wholeSuiteReport(
      contextOf(withCommand(["t"]), run("fine", 0)),
      { workspace: "/w", complete: true },
      "op",
    );
    expect(passing.limitations).toEqual([]);
  });
});
