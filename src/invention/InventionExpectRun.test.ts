import { describe, expect, it } from "vitest";

import { runExpecting } from "./InventionExpectRun.js";

const node = (script: string) => ["node", "-e", script];
const gone = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
};
const options = (pattern: string, timeoutMs = 10_000) => ({
  pattern,
  timeoutMs,
  cwd: process.cwd(),
});

describe("runExpecting", () => {
  it("matches, then kills the program that would sleep forever", async () => {
    const result = await runExpecting(
      node(
        'console.log("pid=" + process.pid); console.log("listening"); setInterval(() => {}, 1000)',
      ),
      options("listening"),
    );
    expect(result).toMatchObject({ matched: true, timedOut: false });
    const pid = Number(/pid=(\d+)/.exec(result.tail)?.[1]);
    expect(gone(pid)).toBe(true);
  });

  it("times out when the pattern never appears", async () => {
    const result = await runExpecting(
      node("setInterval(() => {}, 1000)"),
      options("never", 300),
    );
    expect(result).toMatchObject({ matched: false, timedOut: true });
  });

  it("reports an exit without a match and its exit code", async () => {
    const result = await runExpecting(
      node('console.error("boom"); process.exit(1)'),
      options("hello"),
    );
    expect(result).toMatchObject({
      matched: false,
      timedOut: false,
      exitCode: 1,
    });
    expect(result.tail).toContain("boom");
  });

  it("kills a grandchild that outlives the program", async () => {
    const script = `
      const { spawn } = require("node:child_process");
      const child = spawn("node", ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      console.log("grandchild=" + child.pid);
      setInterval(() => {}, 1000);`;
    const result = await runExpecting(node(script), options("grandchild=\\d+"));
    expect(result.matched).toBe(true);
    const pid = Number(/grandchild=(\d+)/.exec(result.tail)?.[1]);
    expect(gone(pid)).toBe(true);
  });

  it("reports an invalid pattern without spawning", async () => {
    const result = await runExpecting(node("1"), options("(bad"));
    expect(result.matched).toBe(false);
    expect(result.tail).toContain("Invalid pattern");
  });

  it("stops when aborted", async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    const result = await runExpecting(node("setInterval(() => {}, 1000)"), {
      ...options("never"),
      signal: controller.signal,
    });
    expect(result).toMatchObject({ matched: false, timedOut: false });
  });

  it("kills a program that ignores SIGTERM with SIGKILL after the grace period", async () => {
    const script =
      'process.on("SIGTERM", () => {}); console.log("pid=" + process.pid); console.log("ready"); setInterval(() => {}, 1000)';
    const result = await runExpecting(node(script), options("ready"));
    expect(result.matched).toBe(true);
    expect(result.durationMs).toBeGreaterThanOrEqual(1900);
    const pid = Number(/pid=(\d+)/.exec(result.tail)?.[1]);
    expect(gone(pid)).toBe(true);
  });
});
