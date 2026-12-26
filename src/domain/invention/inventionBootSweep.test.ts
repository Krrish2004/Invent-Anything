import { describe, expect, it } from "vitest";
import {
  parseBootSweep,
  sweepConflict,
  sweepReport,
  sweepVariants,
} from "./inventionBootSweep.js";

const FILE = "tests/boot_irq.sweep";
const parse = (text: string) => parseBootSweep(text, FILE);
const refusalOf = (text: string): string => {
  const result = parse(text);
  return result.ok ? "accepted" : result.error;
};
const variantsOf = (text: string) => {
  const result = parse(text);
  if (!result.ok) throw new Error(result.error);
  return sweepVariants(result.value);
};

describe("parseBootSweep", () => {
  it("reads every axis in file order, skipping comments and blank lines", () => {
    const text = [
      "# CPU counts first: the race needs a second CPU",
      "smp 1 2",
      "",
      "  mem 64M 1G  ",
      "icount off 3",
      "seed 0 999999999\r",
    ].join("\n");
    expect(parse(text)).toEqual({
      ok: true,
      value: [
        { axis: "smp", values: ["1", "2"] },
        { axis: "mem", values: ["64M", "1G"] },
        { axis: "icount", values: ["off", "3"] },
        { axis: "seed", values: ["0", "999999999"] },
      ],
    });
  });

  it("accepts the bounds of each axis and drops leading zeros", () => {
    expect(parse("smp 1 64\nicount 0 10\n")).toMatchObject({ ok: true });
    expect(parse("seed\t007 \t7000")).toEqual({
      ok: true,
      value: [{ axis: "seed", values: ["7", "7000"] }],
    });
    expect(parse("smp 02 004")).toEqual({
      ok: true,
      value: [{ axis: "smp", values: ["2", "4"] }],
    });
    expect(parse("mem 999999G")).toMatchObject({ ok: true });
  });

  it("refuses an unknown axis with the names it knows", () => {
    expect(refusalOf("smp 2\ncpus 4\n")).toBe(
      `${FILE}:2: unknown axis "cpus": write one of smp, mem, icount, seed`,
    );
    expect(refusalOf("SMP 2")).toContain('unknown axis "SMP"');
    expect(refusalOf("constructor 2")).toContain('unknown axis "constructor"');
  });

  it("refuses a value outside its axis", () => {
    const takes = {
      smp: "CPU counts from 1 to 64",
      mem: "memory sizes, digits and then M or G (such as 256M)",
      icount: "instruction counter shifts from 0 to 10, or off",
      seed: "seeds from 0 to 999999999",
    };
    const bad: [keyof typeof takes, string][] = [
      ["smp", "0"],
      ["smp", "65"],
      ["smp", "two"],
      ["smp", "-1"],
      ["mem", "64"],
      ["mem", "64m"],
      ["mem", "0M"],
      ["mem", "1.5G"],
      ["mem", "1234567M"],
      ["icount", "11"],
      ["icount", "auto"],
      ["icount", "OFF"],
      ["seed", "1000000000"],
      ["seed", "0x10"],
      ["seed", "-3"],
    ];
    for (const [axis, word] of bad)
      expect(refusalOf(`# sweep\n${axis} ${word}`), `${axis} ${word}`).toBe(
        `${FILE}:2: ${axis} takes ${takes[axis]}, not ${JSON.stringify(word)}`,
      );
    // A good value before the bad one changes nothing.
    expect(refusalOf("smp 1 2 65")).toContain('not "65"');
  });

  it("says that a comment needs a line of its own", () => {
    expect(refusalOf("smp 1 2 # CPUs")).toBe(
      `${FILE}:1: smp takes CPU counts from 1 to 64, not "#"; a # may only start a comment line`,
    );
  });

  it("refuses an axis with no value, with nine values or with a value twice", () => {
    expect(refusalOf("seed")).toBe(
      `${FILE}:1: seed takes 1 to 8 values but the line has 0`,
    );
    expect(refusalOf("seed 1 2 3 4 5 6 7 8 9")).toBe(
      `${FILE}:1: seed takes 1 to 8 values but the line has 9`,
    );
    expect(parse("seed 1 2 3 4 5 6 7 8")).toMatchObject({ ok: true });
    expect(refusalOf("smp 2 4 02")).toBe(
      `${FILE}:1: smp lists the value 2 twice`,
    );
  });

  it("refuses an axis that is given twice", () => {
    expect(refusalOf("smp 1\nseed 1\n\nsmp 2\n")).toBe(
      `${FILE}:4: smp is given twice (first on line 1)`,
    );
  });

  it("refuses a file with no axis", () => {
    const none = `${FILE}: no axis found: write at least one of smp, mem, icount, seed`;
    expect(refusalOf("")).toBe(none);
    expect(refusalOf("# smp 1 2\n\n")).toBe(none);
  });

  it("runs 16 variants and refuses more, with the count", () => {
    // No product of two value counts up to 8 is 17: 18 is the first count over the limit.
    expect(variantsOf("smp 1 2\nseed 1 2 3 4 5 6 7 8")).toHaveLength(16);
    const four = variantsOf("smp 1 2\nmem 1M 2M\nicount 1 2\nseed 1 2");
    expect(four).toHaveLength(16);
    expect(refusalOf("smp 1 2 4\nseed 1 2 3 4 5 6")).toBe(
      `${FILE}: the sweep has 18 variants and at most 16 are run: list fewer values`,
    );
    expect(refusalOf("smp 1 2 3\nmem 1M 2M 3M\nseed 1 2")).toContain(
      "the sweep has 18 variants",
    );
  });
});

describe("sweepVariants", () => {
  it("gives the product in file order, the first axis changing slowest", () => {
    const labels = variantsOf("smp 1 2\nseed 7 8 9").map((v) => v.label);
    expect(labels).toEqual([
      "smp=1 seed=7",
      "smp=1 seed=8",
      "smp=1 seed=9",
      "smp=2 seed=7",
      "smp=2 seed=8",
      "smp=2 seed=9",
    ]);
    const swapped = variantsOf("seed 7 8\nsmp 1 2").map((v) => v.label);
    expect(swapped).toEqual([
      "seed=7 smp=1",
      "seed=7 smp=2",
      "seed=8 smp=1",
      "seed=8 smp=2",
    ]);
  });

  it("writes the arguments of each axis as words of a .qemu file", () => {
    expect(variantsOf("smp 4")).toEqual([
      { label: "smp=4", args: ["-smp", "4"] },
    ]);
    expect(variantsOf("mem 256M")).toEqual([
      { label: "mem=256M", args: ["-m", "256M"] },
    ]);
    expect(variantsOf("icount 3 off")).toEqual([
      { label: "icount=3", args: ["-icount", "shift=3"] },
      { label: "icount=off", args: [] },
    ]);
    expect(variantsOf("seed 42")).toEqual([
      { label: "seed=42", args: ["-append", "seed=42"] },
    ]);
  });

  it("joins the arguments of a variant in file order", () => {
    const [first] = variantsOf("icount 2\nseed 5\nmem 1G\nsmp 2");
    expect(first?.label).toBe("icount=2 seed=5 mem=1G smp=2");
    const words = "-icount shift=2 -append seed=5 -m 1G -smp 2";
    expect(first?.args).toEqual(words.split(" "));
  });

  it("gives no variant for no axis", () => {
    expect(sweepVariants([])).toEqual([]);
  });
});

describe("sweepConflict", () => {
  const seeded = [{ axis: "seed", values: ["1", "2"] }] as const;
  const cpus = [{ axis: "smp", values: ["1", "2"] }] as const;

  it("refuses a seed axis over a .qemu file with an -append of its own", () => {
    const args = ["-device", "virtio-gpu-pci", "-append", "quiet"];
    expect(sweepConflict(seeded, args)).toContain(
      "the .qemu file has an -append of its own",
    );
    expect(sweepConflict(seeded, ["--append", "quiet"])).toBeDefined();
  });

  it("lets every other pair run", () => {
    const gpu = ["-device", "virtio-gpu-pci"];
    expect(sweepConflict(seeded, gpu)).toBeUndefined();
    expect(sweepConflict(seeded, [])).toBeUndefined();
    expect(sweepConflict(cpus, ["-append", "quiet"])).toBeUndefined();
    // The words are compared whole: a value that only holds the text is no option.
    expect(sweepConflict(seeded, ["-name", "-append-test"])).toBeUndefined();
  });
});

describe("sweepReport", () => {
  const passed = (label: string) => ({ label, ok: true, text: "boot ok: x" });
  const tail = Array.from({ length: 20 }, (_, i) => `serial line ${i + 1}`);

  it("says how many variants passed", () => {
    expect(sweepReport([passed("smp=1"), passed("smp=2")])).toEqual({
      passed: true,
      lines: ["sweep ok: 2 variants"],
    });
    expect(sweepReport([passed("smp=1")]).lines).toEqual([
      "sweep ok: 1 variant",
    ]);
  });

  it("names each failing variant with the last 12 lines of its output", () => {
    const failing = { label: "smp=2 seed=1", ok: false };
    const report = sweepReport([
      passed("smp=1 seed=1"),
      { ...failing, text: `${tail.join("\n")}\n\n` },
      passed("smp=1 seed=2"),
      { label: "smp=2 seed=2", ok: false, text: "boot failed: exit 3" },
    ]);
    expect(report.passed).toBe(false);
    expect(report.lines).toEqual([
      "sweep failed: smp=2 seed=1",
      ...tail.slice(8),
      "sweep failed: smp=2 seed=2",
      "boot failed: exit 3",
      "sweep failed: 2 of 4 variants: smp=2 seed=1, smp=2 seed=2",
    ]);
  });

  it("shows no output lines for a variant that printed nothing", () => {
    const report = sweepReport([{ label: "seed=3", ok: false, text: " \n" }]);
    expect(report).toEqual({
      passed: false,
      lines: ["sweep failed: seed=3", "sweep failed: 1 of 1 variant: seed=3"],
    });
  });

  it("does not pass a sweep in which no variant ran", () => {
    expect(sweepReport([])).toEqual({
      passed: false,
      lines: ["sweep failed: no variant ran"],
    });
  });
});
