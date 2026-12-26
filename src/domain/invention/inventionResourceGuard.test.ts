import { describe, expect, it } from "vitest";
import {
  allowedConcurrency,
  memoryRefusal,
  parseMemInfo,
  resourceGuardSettings,
  type MemoryFacts,
} from "./inventionResourceGuard.js";

/** Lines of a real `/proc/meminfo`, from a 16 GiB laptop that is nearly out of memory. */
const MEMINFO = [
  "MemTotal:       16303428 kB",
  "MemFree:          219368 kB",
  "MemAvailable:    1234568 kB",
  "Buffers:           61440 kB",
  "Cached:          2117220 kB",
  "SwapCached:       182164 kB",
  "Active(anon):    8914408 kB",
  "Unevictable:        5120 kB",
  "SwapTotal:       4194300 kB",
  "SwapFree:        1048576 kB",
  "HugePages_Total:       0",
  "Hugepagesize:       2048 kB",
  "DirectMap4k:      478260 kB",
  "",
].join("\n");

/** The settings of an environment that names none. */
const DEFAULTS = { minFreeMb: 1536, reserveMb: 2048, workerMb: 1024 };

/** Facts that say nothing usable about the available memory. */
const UNKNOWN: readonly (MemoryFacts | undefined)[] = [
  undefined,
  {},
  { totalMb: 16_000, swapFreeMb: 0 },
  { availableMb: Number.NaN },
];

const allowed = (wanted: number, availableMb: number, settings = DEFAULTS) =>
  allowedConcurrency(wanted, { availableMb }, settings);
const refusal = (availableMb: number, settings = DEFAULTS) =>
  memoryRefusal({ availableMb }, settings);

describe("parseMemInfo", () => {
  it("reads total, available and free swap in MiB", () => {
    expect(parseMemInfo(MEMINFO)).toEqual({
      totalMb: 15921,
      availableMb: 1205,
      swapFreeMb: 1024,
    });
  });

  it("leaves a field undefined when its line is missing", () => {
    const old = parseMemInfo("MemTotal: 8388608 kB\nMemFree: 524288 kB\n");
    expect(old).toEqual({ totalMb: 8192 });
    expect(old.availableMb).toBeUndefined();
    expect(old.swapFreeMb).toBeUndefined();
    expect(parseMemInfo("")).toEqual({});
    expect(parseMemInfo("not meminfo\nMem: 12 total\n")).toEqual({});
  });

  it("skips a line that is not a name, a whole number and kB", () => {
    expect(parseMemInfo("MemAvailable: 2048 kB").availableMb).toBe(2);
    const lines = [
      "MemAvailable: 2048",
      "MemAvailable: 2048 MB",
      "MemAvailable: -2048 kB",
      "MemAvailable: 20.48 kB",
      "MemAvailable: 2048 kB extra",
      "MemAvailable: 1234567890123456 kB",
      " MemAvailable: 2048 kB",
      "memavailable: 2048 kB",
      "MemAvailableNow: 2048 kB",
      "XMemAvailable: 2048 kB",
      "MemAvailable 2048 kB",
    ];
    for (const line of lines)
      expect(parseMemInfo(line).availableMb, line).toBeUndefined();
  });

  it("accepts tabs, trailing spaces and Windows line ends", () => {
    const text =
      "MemTotal:\t4096 kB \r\nMemAvailable:   2048 kB\r\nSwapFree: 0 kB";
    expect(parseMemInfo(text)).toEqual({
      totalMb: 4,
      availableMb: 2,
      swapFreeMb: 0,
    });
  });

  it("rounds down to whole MiB and keeps the first line of a name", () => {
    expect(parseMemInfo("MemAvailable: 1023 kB").availableMb).toBe(0);
    expect(parseMemInfo("MemAvailable: 2047 kB").availableMb).toBe(1);
    const twice = parseMemInfo("SwapFree: 4096 kB\nSwapFree: 8192 kB");
    expect(twice.swapFreeMb).toBe(4);
    const huge = parseMemInfo("MemTotal: 999999999999999 kB");
    expect(huge.totalMb).toBe(976_562_499_999);
  });
});

describe("resourceGuardSettings", () => {
  it("defaults to a 1536 floor, a 2048 reserve and 1024 for a worker", () => {
    expect(resourceGuardSettings({})).toEqual({
      minFreeMb: 1536,
      reserveMb: 2048,
      workerMb: 1024,
    });
  });

  it("reads each setting from its own variable", () => {
    const settings = resourceGuardSettings({
      REA_IA_MIN_FREE_MB: "512",
      REA_IA_RESERVE_MB: "4096",
      REA_IA_WORKER_MB: "3000",
    });
    expect(settings).toEqual({
      minFreeMb: 512,
      reserveMb: 4096,
      workerMb: 3000,
    });
    expect(resourceGuardSettings({ REA_IA_WORKER_MB: "1" }).workerMb).toBe(1);
  });

  it("takes 0 as no floor and no reserve, but not as a worker's size", () => {
    const zero = resourceGuardSettings({
      REA_IA_MIN_FREE_MB: "0",
      REA_IA_RESERVE_MB: "0",
      REA_IA_WORKER_MB: "0",
    });
    expect(zero).toEqual({ minFreeMb: 0, reserveMb: 0, workerMb: 1024 });
  });

  it("falls back to the defaults on values that are not whole numbers", () => {
    const bad = ["", " ", "abc", "-1", "+1", "1.5", "1e3", "0x10", "12 MB"];
    for (const value of [...bad, "1234567890"]) {
      const settings = resourceGuardSettings({
        REA_IA_MIN_FREE_MB: value,
        REA_IA_RESERVE_MB: value,
        REA_IA_WORKER_MB: value,
      });
      expect(settings, JSON.stringify(value)).toEqual(DEFAULTS);
    }
    const unset = resourceGuardSettings({ REA_IA_MIN_FREE_MB: undefined });
    expect(unset).toEqual(DEFAULTS);
  });

  it("accepts spaces around a value, leading zeros and nine digits", () => {
    const settings = resourceGuardSettings({
      REA_IA_MIN_FREE_MB: " 512 ",
      REA_IA_RESERVE_MB: "0512\n",
      REA_IA_WORKER_MB: "999999999",
    });
    expect(settings).toEqual({
      minFreeMb: 512,
      reserveMb: 512,
      workerMb: 999_999_999,
    });
  });
});

describe("allowedConcurrency", () => {
  it("keeps the request when memory has room for it", () => {
    expect(allowed(3, 8192)).toEqual({ concurrency: 3 });
    // The 2048 reserve and three workers of 1024 fit in 5120 MiB exactly.
    expect(allowed(3, 5120)).toEqual({ concurrency: 3 });
    expect(allowed(1, 64_000)).toEqual({ concurrency: 1 });
  });

  it("lowers the request to the workers that fit above the reserve, and says why", () => {
    expect(allowed(3, 5119)).toEqual({
      concurrency: 2,
      reason:
        "Memory allows a concurrency of 2, not the requested 3: 5119 MiB is available, 2048 MiB is kept in reserve (REA_IA_RESERVE_MB) and each worker is counted as 1024 MiB (REA_IA_WORKER_MB).",
    });
    expect(allowed(8, 4096).concurrency).toBe(2);
  });

  it("never goes under 1, and says so when no worker fits above the reserve", () => {
    expect(allowed(3, 1000)).toEqual({
      concurrency: 1,
      reason:
        "No worker fits above the reserve, so the concurrency is the minimum of 1, not the requested 3: 1000 MiB is available, 2048 MiB is kept in reserve (REA_IA_RESERVE_MB) and each worker is counted as 1024 MiB (REA_IA_WORKER_MB).",
    });
    // 3071 MiB is one MiB short of a worker above the reserve; 3072 fits one.
    expect(allowed(3, 3071)).toEqual({
      concurrency: 1,
      reason:
        "No worker fits above the reserve, so the concurrency is the minimum of 1, not the requested 3: 3071 MiB is available, 2048 MiB is kept in reserve (REA_IA_RESERVE_MB) and each worker is counted as 1024 MiB (REA_IA_WORKER_MB).",
    });
    expect(allowed(3, 3072)).toEqual({
      concurrency: 1,
      reason:
        "Memory allows a concurrency of 1, not the requested 3: 3072 MiB is available, 2048 MiB is kept in reserve (REA_IA_RESERVE_MB) and each worker is counted as 1024 MiB (REA_IA_WORKER_MB).",
    });
    expect(allowed(1, 0)).toEqual({ concurrency: 1 });
  });

  it("uses the configured reserve and worker size", () => {
    const settings = resourceGuardSettings({
      REA_IA_RESERVE_MB: "0",
      REA_IA_WORKER_MB: "512",
    });
    expect(allowed(8, 2047, settings).concurrency).toBe(3);
    expect(allowed(8, 2048, settings).concurrency).toBe(4);
    expect(allowed(8, 2048, settings).reason).toContain(
      "0 MiB is kept in reserve (REA_IA_RESERVE_MB) and each worker is counted as 512 MiB",
    );
  });

  it("leaves the request alone when the guard is off or memory is unknown", () => {
    const kept = { concurrency: 8 };
    const off = resourceGuardSettings({ REA_IA_MIN_FREE_MB: "0" });
    expect(allowed(8, 100, off)).toEqual(kept);
    for (const facts of UNKNOWN)
      expect(allowedConcurrency(8, facts, DEFAULTS)).toEqual(kept);
  });
});

describe("memoryRefusal", () => {
  it("refuses under the floor, naming the numbers and both ways out", () => {
    const facts = { totalMb: 15921, availableMb: 900, swapFreeMb: 0 };
    expect(memoryRefusal(facts, DEFAULTS)).toBe(
      "Only 900 MiB of the machine's 15921 MiB of memory is available (0 MiB of swap is free), under the 1536 MiB floor IA needs to start work; close other programs, or set REA_IA_MIN_FREE_MB=0 to switch the guard off.",
    );
  });

  it("leaves out the total and the swap it does not know", () => {
    expect(refusal(900)).toBe(
      "Only 900 MiB of memory is available, under the 1536 MiB floor IA needs to start work; close other programs, or set REA_IA_MIN_FREE_MB=0 to switch the guard off.",
    );
  });

  it("lets work start at the floor exactly and refuses one MiB under it", () => {
    expect(refusal(1536)).toBeUndefined();
    expect(refusal(64_000)).toBeUndefined();
    expect(refusal(1535)).toContain("Only 1535 MiB of memory is available");
    expect(refusal(0)).toContain("Only 0 MiB of memory is available");
  });

  it("uses the configured floor", () => {
    const settings = resourceGuardSettings({ REA_IA_MIN_FREE_MB: "4096" });
    expect(refusal(4096, settings)).toBeUndefined();
    expect(refusal(4095, settings)).toContain("under the 4096 MiB floor");
  });

  it("is undefined when the guard is off or memory is unknown", () => {
    const off = resourceGuardSettings({ REA_IA_MIN_FREE_MB: "0" });
    expect(refusal(0, off)).toBeUndefined();
    for (const facts of UNKNOWN)
      expect(memoryRefusal(facts, DEFAULTS)).toBeUndefined();
  });

  it("refuses on the parsed text of a machine that is nearly out of memory", () => {
    expect(memoryRefusal(parseMemInfo(MEMINFO), DEFAULTS)).toContain(
      "Only 1205 MiB of the machine's 15921 MiB of memory is available (1024 MiB of swap is free), under the 1536 MiB floor",
    );
  });
});
