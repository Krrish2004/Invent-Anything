import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { withEnv } from "../../tests/fixtures/inventionV9FakeClaude.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import {
  freeDiskBytes,
  sandboxReserveBytes,
  sandboxSpaceRefusal,
} from "./InventionSandboxSpace.js";

const MIB = 1024 * 1024;
/** More bytes than any disk has free. */
const HUGE = Number.MAX_SAFE_INTEGER;
const VARIABLE = "REA_IA_SANDBOX_RESERVE_MB";
/** The reserve in MiB that an environment with this value of the variable gives. */
const reserveMb = (value: string): number =>
  sandboxReserveBytes({ REA_IA_SANDBOX_RESERVE_MB: value }) / MIB;
/** A fake reader of free disk space that always reports the same number. */
const reports = (bytes: number | undefined) => async () => bytes;
/** Linux mounts procfs at /proc, a filesystem that reports no size at all. */
const hasProcfs = process.platform === "linux" && existsSync("/proc/self");

describe("sandboxReserveBytes", () => {
  it("is 1024 MiB when the environment names no reserve", () => {
    expect(sandboxReserveBytes({}) / MIB).toBe(1024);
    expect(reserveMb("")).toBe(1024);
    expect(reserveMb("   ")).toBe(1024);
  });

  it("reads a whole number of MiB, and 0 keeps no reserve", () => {
    expect(reserveMb("4096")).toBe(4096);
    expect(reserveMb(" 256 ")).toBe(256);
    expect(reserveMb("0")).toBe(0);
  });

  it("falls back to 1024 MiB for a bad value", () => {
    for (const bad of ["lots", "-1", "1.5", "1e3", "0x400", "512MB"])
      expect(reserveMb(bad), bad).toBe(1024);
    expect(reserveMb("1234567890")).toBe(1024);
  });
});

describe("sandboxSpaceRefusal", () => {
  it("lets a copy through when the free space holds it and the reserve", async () => {
    const fits = await sandboxSpaceRefusal("/data/sb", 50 * MIB, {
      reserveBytes: 100 * MIB,
      freeBytes: reports(150 * MIB),
    });
    expect(fits).toBeUndefined();
    const empty = await sandboxSpaceRefusal("/data/sb", 0, {
      reserveBytes: 0,
      freeBytes: reports(0),
    });
    expect(empty).toBeUndefined();
  });

  it("refuses one byte short, naming the numbers, the folder and what to do", async () => {
    const message = await sandboxSpaceRefusal("/data/sb", 50 * MIB, {
      reserveBytes: 100 * MIB,
      freeBytes: reports(150 * MIB - 1),
    });
    expect(message).toContain(
      "Only 149 MiB of disk space is free at /data/sb, but a sandbox copy of 50 MiB needs 150 MiB there",
    );
    expect(message).toContain(
      "a reserve of 100 MiB (REA_IA_SANDBOX_RESERVE_MB)",
    );
    expect(message).toContain("free some disk space");
    expect(message).toContain(
      "set REA_IA_SANDBOX_DIR to a folder on another disk",
    );
    expect(message).toContain(
      "or run without isolate (a concurrency above 1 can switch isolate on: use a concurrency of 1).",
    );
  });

  it("does not refuse when the free space cannot be read", async () => {
    const unreadable = [
      reports(undefined),
      reports(Number.NaN),
      async () => {
        throw new Error("statfs failed");
      },
    ];
    for (const freeBytes of unreadable) {
      const refusal = await sandboxSpaceRefusal("/data/sb", 50 * MIB, {
        reserveBytes: 100 * MIB,
        freeBytes,
      });
      expect(refusal).toBeUndefined();
    }
  });

  it("takes the reserve from the environment, and the default for a bad value", async () => {
    const options = { freeBytes: reports(1024 * MIB - 1) };
    const check = (value: string | undefined) =>
      withEnv(VARIABLE, value, () => sandboxSpaceRefusal("/sb", 0, options));
    expect(await check("512")).toBeUndefined();
    expect(await check("lots")).toContain("a reserve of 1024 MiB");
    expect(await check(undefined)).toContain("needs 1024 MiB there");
  });
});

describe("freeDiskBytes", () => {
  it("reads the free space of a real folder with statfs", async () => {
    const dir = await createTestTempDirectory("rea-sandbox-space-");
    expect(await freeDiskBytes(dir)).toBeGreaterThan(0);
    const none = await sandboxSpaceRefusal(dir, 0, { reserveBytes: 0 });
    expect(none).toBeUndefined();
    const all = await sandboxSpaceRefusal(dir, HUGE, { reserveBytes: 0 });
    expect(all).toContain(`MiB of disk space is free at ${dir}, but`);
  });

  it("rejects for a missing folder, which the check counts as unknown", async () => {
    const dir = await createTestTempDirectory("rea-sandbox-space-");
    const missing = join(dir, "missing");
    await expect(freeDiskBytes(missing)).rejects.toThrow();
    expect(await sandboxSpaceRefusal(missing, HUGE)).toBeUndefined();
  });

  it.skipIf(!hasProcfs)(
    "is unknown for a filesystem that reports no size, such as /proc (skipped without a Linux procfs)",
    async () => {
      expect(await freeDiskBytes("/proc")).toBeUndefined();
      expect(await sandboxSpaceRefusal("/proc", HUGE)).toBeUndefined();
    },
  );
});
