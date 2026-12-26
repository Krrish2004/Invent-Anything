import { describe, expect, it } from "vitest";

import { qemuFaultSummary } from "./inventionQemuLog.js";

const NO_FAULT = "no CPU exception or triple fault in the QEMU log";
const STRAY_IRQ =
  "interrupt request on exception vector 0x08 (remap the PIC to vectors 0x20 and up before enabling interrupts)";
const ADVICE = /^a double fault means .+: check that the IDT is loaded/u;

/** A `check_exception` line: `vector` was raised while `old` was being delivered. */
const raised = (vector: number, old = 0xffff_ffff): string =>
  `check_exception old: 0x${old.toString(16)} new 0x${vector.toString(16)}`;

interface RecordFields {
  readonly code?: number;
  readonly eip?: string;
  readonly cr2?: string;
  readonly software?: boolean;
}

/** An interrupt record line as qemu-system-i386 writes it. */
const record = (vector: number, fields: RecordFields = {}): string => {
  const eip = fields.eip ?? "00100123";
  return [
    `     0: v=${vector.toString(16).padStart(2, "0")}`,
    `e=${(fields.code ?? 0).toString(16).padStart(4, "0")}`,
    `i=${fields.software === true ? 1 : 0} cpl=0`,
    `IP=0008:${eip} pc=${eip} SP=0010:00104ff0`,
    fields.cr2 === undefined
      ? "env->regs[R_EAX]=00000000"
      : `CR2=${fields.cr2}`,
  ].join(" ");
};

/** The register dump QEMU writes after every record and reset; none of it is a record. */
const dump = (eip: string): string[] => [
  "EAX=00000000 EBX=00009500 ECX=00000000 EDX=00000000",
  "ESI=00000000 EDI=00000000 EBP=00000000 ESP=00104ff0",
  `EIP=${eip} EFL=00000006 [-----P-] CPL=0 II=0 A20=1 SMM=0 HLT=0`,
  "CS =0008 00000000 ffffffff 00cf9a00 DPL=0 CS32 [-R-]",
  "IDT=     00000000 00000000",
  "CR0=00000011 CR2=00000000 CR3=00000000 CR4=00000000",
];

/** What QEMU logs before the kernel runs: its own resets, SMM entries and the BIOS timer. */
const STARTUP = [
  "CPU Reset (CPU 0)",
  ...dump("00000000"),
  "CPU Reset (CPU 0)",
  ...dump("0000fff0"),
  "SMM: enter",
  ...dump("000ebd5c"),
  "SMM: after RSM",
  ...dump("000ebd5c"),
  "Servicing hardware INT=0x08",
  "Servicing hardware INT=0x08",
];

const summary = (lines: readonly string[]): string[] =>
  qemuFaultSummary(lines.join("\n")).split("\n");

const eip = (at: number): string =>
  (0x100000 + at).toString(16).padStart(8, "0");
/** Records of `length` invalid opcode faults, each at its own address. */
const run = (length: number): string[] =>
  Array.from({ length }, (_, at) => record(6, { eip: eip(at) }));
/** The summary text of fault `at` of such a run. */
const handled = (at: number): string =>
  `exception 0x06 (invalid opcode) at EIP 0x${eip(at)}`;

describe("qemuFaultSummary on a fault chain", () => {
  it("summarises a page fault that ends in a triple fault and a reset", () => {
    const lines = summary([
      ...STARTUP,
      raised(0xe),
      record(0xe, { code: 2, cr2: "00000000" }),
      ...dump("00100123"),
      raised(0xd, 0xe),
      record(8),
      ...dump("00100123"),
      raised(0xd, 8),
      "Triple fault",
      "CPU Reset (CPU 0)",
      ...dump("00100123"),
      raised(6),
      record(6, { eip: "00100200" }),
    ]);
    expect(lines.slice(0, 3)).toEqual([
      "exception 0x0e (page fault) at EIP 0x00100123, error code 0x0002, CR2 0x00000000",
      "then exception 0x08 (double fault) at EIP 0x00100123, error code 0x0000",
      "then a triple fault and CPU reset",
    ]);
    expect(lines.at(-1)).toMatch(ADVICE);
    expect(lines).toHaveLength(4);
  });

  it("reports a triple fault with no reset, as under -no-reboot", () => {
    const lines = summary([
      raised(0xd),
      record(0xd, { code: 0x10 }),
      raised(0xd, 0xd),
      record(8),
      raised(0xd, 8),
      "Triple fault",
    ]);
    expect(lines.slice(0, 3)).toEqual([
      "exception 0x0d (general protection fault) at EIP 0x00100123, error code 0x0010",
      "then exception 0x08 (double fault) at EIP 0x00100123, error code 0x0000",
      "then a triple fault",
    ]);
    expect(lines.at(-1)).toMatch(ADVICE);
    expect(lines).toHaveLength(4);
  });

  it("reports a triple fault from a log that holds no exception lines", () => {
    const lines = summary([...STARTUP, "Triple fault", "CPU Reset (CPU 0)"]);
    expect(lines[0]).toBe("a triple fault and CPU reset");
    expect(lines.at(-1)).toMatch(ADVICE);
    expect(lines).toHaveLength(2);
  });

  it("reports a reset that follows a handled exception", () => {
    const lines = summary([
      ...STARTUP,
      raised(0),
      record(0, { eip: "00100200" }),
      ...dump("00100200"),
      "CPU Reset (CPU 0)",
    ]);
    expect(lines).toEqual([
      "exception 0x00 (divide error) at EIP 0x00100200",
      "then a CPU reset",
    ]);
  });

  it("reads check_exception lines alone when no record follows them", () => {
    const lines = summary([raised(0xe), raised(0xd, 0xe), raised(0xd, 8)]);
    expect(lines.slice(0, 3)).toEqual([
      "exception 0x0e (page fault)",
      "then exception 0x0d (general protection fault)",
      "then a triple fault",
    ]);
    expect(lines).toHaveLength(4);
    expect(summary([raised(6)])).toEqual(["exception 0x06 (invalid opcode)"]);
    expect(summary([raised(0xd), "CPU Reset (CPU 0)"])).toEqual([
      "exception 0x0d (general protection fault)",
      "then a CPU reset",
    ]);
  });

  it("passes over timer ticks inside a fault chain", () => {
    const tick = [
      "Servicing hardware INT=0x20",
      record(0x20),
      ...dump("00100040"),
    ];
    const fault = [
      raised(0xe),
      record(0xe, { cr2: "deadbeef" }),
      ...dump("00100123"),
    ];
    const lines = summary([
      ...STARTUP,
      ...fault,
      ...tick,
      ...fault,
      ...tick,
      "CPU Reset (CPU 0)",
    ]);
    expect(lines).toEqual([
      "exception 0x0e (page fault) at EIP 0x00100123, error code 0x0000, CR2 0xdeadbeef (2 times)",
      "then a CPU reset",
    ]);
  });

  it("tells an interrupt request on an exception vector from a double fault", () => {
    const request = "Servicing hardware INT=0x08";
    const irq = [request, record(8, { eip: "00100050" })];
    expect(summary(irq)).toEqual([STRAY_IRQ]);
    const lines = summary([
      ...irq,
      raised(0xd),
      record(0xd, { code: 0x42, eip: "00100050" }),
      raised(0xd, 0xd),
      record(8, { eip: "00100050" }),
      raised(0xd, 8),
    ]);
    expect(lines.slice(0, 4)).toEqual([
      STRAY_IRQ,
      "then exception 0x0d (general protection fault) at EIP 0x00100050, error code 0x0042",
      "then exception 0x08 (double fault) at EIP 0x00100050, error code 0x0000",
      "then a triple fault",
    ]);
    expect(lines).toHaveLength(5);
  });

  it("counts a vector 8 record as a double fault when no interrupt request is right above it", () => {
    const lines = summary([
      "Servicing hardware INT=0x08",
      raised(0xd, 0xd),
      record(8),
    ]);
    expect(lines[0]).toBe(
      "exception 0x08 (double fault) at EIP 0x00100123, error code 0x0000",
    );
  });
});

describe("qemuFaultSummary on one exception", () => {
  it("names the address RIP in a 64-bit record", () => {
    const line = record(0xe, {
      eip: "ffffffff80100123",
      cr2: "0000000000000010",
    });
    expect(qemuFaultSummary(line)).toBe(
      "exception 0x0e (page fault) at RIP 0xffffffff80100123, error code 0x0000, CR2 0x0000000000000010",
    );
  });

  it("shows an error code only for an exception that has one, or when it is not zero", () => {
    expect(qemuFaultSummary(record(6))).toBe(
      "exception 0x06 (invalid opcode) at EIP 0x00100123",
    );
    expect(qemuFaultSummary(record(0xd))).toBe(
      "exception 0x0d (general protection fault) at EIP 0x00100123, error code 0x0000",
    );
    expect(qemuFaultSummary(record(6, { code: 0x10 }))).toBe(
      "exception 0x06 (invalid opcode) at EIP 0x00100123, error code 0x0010",
    );
  });

  it("names vectors 0 to 21 and leaves the reserved ones unnamed", () => {
    const first = (vector: number): string =>
      summary([record(vector)])[0] ?? "";
    const names: [number, string][] = [
      [0, "divide error"],
      [1, "debug"],
      [2, "non-maskable interrupt"],
      [3, "breakpoint"],
      [4, "overflow"],
      [5, "bound range exceeded"],
      [6, "invalid opcode"],
      [7, "device not available"],
      [8, "double fault"],
      [9, "coprocessor segment overrun"],
      [10, "invalid TSS"],
      [11, "segment not present"],
      [12, "stack-segment fault"],
      [13, "general protection fault"],
      [14, "page fault"],
      [15, "reserved"],
      [16, "x87 floating-point error"],
      [17, "alignment check"],
      [18, "machine check"],
      [19, "SIMD floating-point exception"],
      [20, "virtualization exception"],
      [21, "control protection exception"],
    ];
    for (const [vector, name] of names)
      expect(first(vector)).toContain(`(${name}) at EIP`);
    expect(first(22)).toBe("exception 0x16 at EIP 0x00100123");
    expect(first(31)).toBe("exception 0x1f at EIP 0x00100123");
  });

  it("reads upper-case hex digits and Windows line ends", () => {
    const upper =
      "     0: v=0E e=0002 i=0 cpl=0 IP=0008:0010ABCD pc=0010ABCD SP=0010:00104FF0 CR2=DEADBEEF";
    expect(qemuFaultSummary(upper)).toBe(
      "exception 0x0e (page fault) at EIP 0x0010abcd, error code 0x0002, CR2 0xdeadbeef",
    );
    const log = [raised(0xe), record(0xe, { cr2: "00000000" }), ""];
    expect(qemuFaultSummary(log.join("\r\n"))).toBe(
      "exception 0x0e (page fault) at EIP 0x00100123, error code 0x0000, CR2 0x00000000",
    );
  });
});

describe("qemuFaultSummary on a long run of faults", () => {
  it("merges a fault that repeats", () => {
    const once = [
      raised(0xe),
      record(0xe, { eip: "00100300", cr2: "deadbeef" }),
      ...dump("00100300"),
    ];
    const log = Array.from({ length: 500 }, () => once).flat();
    expect(summary(log)).toEqual([
      "exception 0x0e (page fault) at EIP 0x00100300, error code 0x0000, CR2 0xdeadbeef (500 times)",
    ]);
  });

  it("quotes eight faults whole", () => {
    expect(summary(run(8))).toEqual([
      handled(0),
      ...[1, 2, 3, 4, 5, 6, 7].map((at) => `then ${handled(at)}`),
    ]);
  });

  it("keeps the first two and the last faults of a run too long to quote", () => {
    expect(summary(run(12))).toEqual([
      handled(0),
      `then ${handled(1)}`,
      "then 5 more exceptions",
      ...[7, 8, 9, 10, 11].map((at) => `then ${handled(at)}`),
    ]);
    expect(summary(run(9))[2]).toBe("then 2 more exceptions");
    expect(summary(run(9))).toHaveLength(8);
  });

  it("still shows the faults that lead to a triple fault after many handled ones", () => {
    const lines = summary([
      ...run(30),
      raised(0xe),
      record(0xe, { code: 2, eip: "00105000", cr2: "c0000000" }),
      raised(0xd, 0xe),
      record(8, { eip: "00105000" }),
      raised(0xd, 8),
      "Triple fault",
      "CPU Reset (CPU 0)",
    ]);
    expect(lines.slice(0, 7)).toEqual([
      handled(0),
      `then ${handled(1)}`,
      "then 27 more exceptions",
      `then ${handled(29)}`,
      "then exception 0x0e (page fault) at EIP 0x00105000, error code 0x0002, CR2 0xc0000000",
      "then exception 0x08 (double fault) at EIP 0x00105000, error code 0x0000",
      "then a triple fault and CPU reset",
    ]);
    expect(lines.at(-1)).toMatch(ADVICE);
    expect(lines).toHaveLength(8);
  });
});

describe("qemuFaultSummary without a fault", () => {
  it("says so when the log shows only startup, external interrupts and int instructions", () => {
    const log = [
      ...STARTUP,
      "Servicing hardware INT=0x20",
      record(0x20),
      ...dump("00100040"),
      record(0x80, { software: true }),
      record(3, { software: true }),
      record(0x30),
    ];
    expect(qemuFaultSummary(log.join("\n"))).toBe(NO_FAULT);
    expect(qemuFaultSummary("v=ffffffff e=0 i=0")).toBe(NO_FAULT);
  });

  it("does not count a reset with no fault before it, such as a reboot the guest asks for", () => {
    const log = [
      ...STARTUP,
      record(0x20),
      "CPU Reset (CPU 0)",
      ...dump("0000fff0"),
    ];
    expect(qemuFaultSummary(log.join("\n"))).toBe(NO_FAULT);
  });

  it("returns the last twenty lines as they are when nothing is recognised", () => {
    const lines = Array.from({ length: 30 }, (_, at) => `  line ${at}`);
    expect(qemuFaultSummary(`${lines.join("\n")}\n\n`)).toBe(
      lines.slice(10).join("\n"),
    );
  });

  it("returns a short text whole and an empty one empty", () => {
    expect(qemuFaultSummary("qemu: could not open kernel\n")).toBe(
      "qemu: could not open kernel",
    );
    expect(qemuFaultSummary("")).toBe("");
  });

  it("keeps at most 2000 characters of an unrecognised text", () => {
    const text = Array.from({ length: 20 }, () => "x".repeat(200)).join("\n");
    const kept = qemuFaultSummary(text);
    expect(kept).toHaveLength(2000);
    expect(text.endsWith(kept)).toBe(true);
  });

  it("does not throw on cut or garbled lines", () => {
    const cut = "     0: v=0e e=";
    expect(qemuFaultSummary(cut)).toBe(cut);
    const noDigits = "check_exception old: 0x new 0x";
    expect(qemuFaultSummary(noDigits)).toBe(noDigits);
    const garbled = "\u0000� v= e= IP=: CR2=\r\nTriple";
    expect(qemuFaultSummary(garbled)).toBe(garbled);
    expect(qemuFaultSummary("     0: v=0e e=0002")).toBe(
      "exception 0x0e (page fault), error code 0x0002",
    );
  });
});
