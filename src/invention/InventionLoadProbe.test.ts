import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { probeLoad } from "./InventionLoadProbe.js";

const hasLoadavg = existsSync("/proc/loadavg");

describe("probeLoad", () => {
  it("reads the first field of the file at the given path", async () => {
    const dir = await createTestTempDirectory("rea-load-probe-");
    await writeFile(join(dir, "loadavg"), "17.03 9.40 4.11 23/2101 99\n");
    const probed = await probeLoad(join(dir, "loadavg"));
    expect(probed.load).toBe(17.03);
    expect(Number.isInteger(probed.cpus)).toBe(true);
    expect(probed.cpus).toBeGreaterThan(0);
  });

  it("leaves the load undefined for a file that is not loadavg", async () => {
    const dir = await createTestTempDirectory("rea-load-probe-");
    await writeFile(join(dir, "loadavg"), "hello\n");
    const probed = await probeLoad(join(dir, "loadavg"));
    expect(probed.load).toBeUndefined();
    expect(probed.cpus).toBeGreaterThan(0);
  });

  it("leaves the load undefined, without throwing, when the file cannot be read", async () => {
    const dir = await createTestTempDirectory("rea-load-probe-");
    await mkdir(join(dir, "folder"));
    for (const path of [join(dir, "missing"), join(dir, "folder"), ""]) {
      const probed = await probeLoad(path);
      expect(probed.load, path).toBeUndefined();
      expect(probed.cpus, path).toBeGreaterThan(0);
    }
  });

  it.skipIf(!hasLoadavg)(
    "reads this machine's /proc/loadavg by default (skipped where that file is absent)",
    async () => {
      const probed = await probeLoad();
      expect(typeof probed.load).toBe("number");
      expect(probed.load).toBeGreaterThanOrEqual(0);
      expect(probed.cpus).toBeGreaterThan(0);
    },
  );
});
