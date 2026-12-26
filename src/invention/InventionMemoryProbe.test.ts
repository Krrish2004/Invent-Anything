import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { probeMemory } from "./InventionMemoryProbe.js";

const MEMINFO = [
  "MemTotal:       16303428 kB",
  "MemFree:          219368 kB",
  "MemAvailable:    1234568 kB",
  "SwapFree:        1048576 kB",
  "",
].join("\n");

const hasMeminfo = existsSync("/proc/meminfo");

describe("probeMemory", () => {
  it("reads the memory facts from the file at the given path", async () => {
    const dir = await createTestTempDirectory("rea-memory-probe-");
    await writeFile(join(dir, "meminfo"), MEMINFO);
    expect(await probeMemory(join(dir, "meminfo"))).toEqual({
      totalMb: 15921,
      availableMb: 1205,
      swapFreeMb: 1024,
    });
  });

  it("returns facts that know nothing for a file that is not meminfo", async () => {
    const dir = await createTestTempDirectory("rea-memory-probe-");
    await writeFile(join(dir, "meminfo"), "hello\n");
    const facts = await probeMemory(join(dir, "meminfo"));
    expect(facts).toEqual({});
    expect(facts?.availableMb).toBeUndefined();
  });

  it("returns undefined, without throwing, when the file cannot be read", async () => {
    const dir = await createTestTempDirectory("rea-memory-probe-");
    await mkdir(join(dir, "folder"));
    expect(await probeMemory(join(dir, "missing"))).toBeUndefined();
    expect(await probeMemory(join(dir, "folder"))).toBeUndefined();
    expect(await probeMemory("")).toBeUndefined();
  });

  it.skipIf(!hasMeminfo)(
    "reads this machine's /proc/meminfo by default (skipped where that file is absent)",
    async () => {
      const facts = await probeMemory();
      const total = facts?.totalMb ?? 0;
      expect(total).toBeGreaterThan(0);
      expect(facts?.availableMb).toBeGreaterThanOrEqual(0);
      expect(facts?.availableMb).toBeLessThanOrEqual(total);
    },
  );
});
