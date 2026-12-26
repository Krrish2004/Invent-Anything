import { describe, expect, it } from "vitest";

import {
  guestErrorLines,
  guestLogArgs,
  matchingTraceEvents,
  missingTrace,
  parseTraceFile,
  traceArgs,
} from "./inventionQemuGuestLog.js";

const FILE = "tests/boot_gpu.trace";
const INFO = "virtio_gpu_cmd_get_display_info";
const CREATE = "virtio_gpu_cmd_res_create_2d";
const FLUSH = "virtio_gpu_cmd_res_flush";
const SCANOUT = "virtio_gpu_set_scanout: illegal scanout id specified 5";
const REJECTED =
  "Invalid read at addr 0xFED40030, size 1, region '(null)', reason: rejected";

/** The register dump QEMU writes after every record and reset, as qemu-system-i386 prints it. */
const DUMP = [
  "EAX=00000000 EBX=00009500 ECX=00000000 EDX=00000000",
  "ESI=00000000 EDI=00000000 EBP=00000000 ESP=00104ff0",
  "EIP=00100123 EFL=00000006 [-----P-] CPL=0 II=0 A20=1 SMM=0 HLT=0",
  "ES =0010 00000000 ffffffff 00cf9300 DPL=0 DS   [-WA]",
  "CS =0008 00000000 ffffffff 00cf9a00 DPL=0 CS32 [-R-]",
  "LDT=0000 00000000 0000ffff 00008200 DPL=0 LDT",
  "TR =0000 00000000 0000ffff 00008b00 DPL=0 TSS32-busy",
  "GDT=     00100200 00000017",
  "IDT=     00000000 00000000",
  "CR0=00000011 CR2=00000000 CR3=00000000 CR4=00000000",
  "DR6=ffff0ff0 DR7=00000400",
  "CCS=00000000 CCD=00000000 CCO=EFLAGS",
  "EFER=0000000000000000",
  "FCW=037f FSW=0000 [ST=0] FTW=00 MXCSR=00001f80",
  "FPR0=0000000000000000 0000 FPR1=0000000000000000 0000",
  "XMM00=0000000000000000 0000000000000000 XMM01=0000000000000000 0000000000000000",
];
/** Lines of the dump of a CPU in long mode that the 32-bit dump does not have. */
const DUMP_64 = [
  "RAX=0000000000000000 RBX=0000000000000000 RCX=0000000000000000 RDX=0000000000000000",
  "R8 =0000000000000000 R9 =0000000000000000 R10=0000000000000000 R11=0000000000000000",
  "RIP=ffffffff80100123 RFL=00000246 [---Z-P-] CPL=0 II=0 A20=1 SMM=0 HLT=0",
];

/** What `-d int,cpu_reset` writes from startup to a page fault that ends in a triple fault. */
const INTERRUPT_LOG = [
  "CPU Reset (CPU 0)",
  ...DUMP,
  "SMM: enter",
  ...DUMP,
  "SMM: after RSM",
  ...DUMP,
  "Servicing hardware INT=0x08",
  "check_exception old: 0xffffffff new 0xe",
  "     0: v=0e e=0002 i=0 cpl=0 IP=0008:00100123 pc=00100123 SP=0010:00104ff0 CR2=00000000",
  ...DUMP,
  "     1: v=20 e=0000 i=0 cpl=0 IP=0008:00100040 pc=00100040 SP=0010:00104ff0 env->regs[R_EAX]=00000000",
  ...DUMP_64,
  "check_exception old: 0x8 new 0xd",
  "Triple fault",
  "CPU Reset (CPU 0)",
];

const events = (text: string): string[] => {
  const result = parseTraceFile(text, FILE);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const refused = (text: string): string => {
  const result = parseTraceFile(text, FILE);
  if (result.ok) throw new Error(`accepted ${result.value.join(" ")}`);
  return result.error;
};

describe("guestLogArgs", () => {
  it("logs guest errors alone, or with interrupts and resets", () => {
    const log = "build/run/qemu.log";
    expect(guestLogArgs(log, false)).toEqual(["-d", "guest_errors", "-D", log]);
    expect(guestLogArgs(log, true)).toEqual([
      "-d",
      "guest_errors,int,cpu_reset",
      "-D",
      log,
    ]);
  });
});

describe("guestErrorLines", () => {
  it("finds none in a clean log, with or without the interrupt log", () => {
    expect(guestErrorLines("")).toEqual([]);
    expect(guestErrorLines("\n\n  \n")).toEqual([]);
    expect(guestErrorLines(INTERRUPT_LOG.join("\n"))).toEqual([]);
    expect(guestErrorLines(`${INTERRUPT_LOG.join("\r\n")}\r\n`)).toEqual([]);
  });

  it("finds the guest errors between the lines of the interrupt log", () => {
    const log = [
      ...INTERRUPT_LOG.slice(0, 20),
      SCANOUT,
      ...INTERRUPT_LOG.slice(20),
      `  ${REJECTED}\r`,
      "",
    ];
    expect(guestErrorLines(log.join("\n"))).toEqual([SCANOUT, REJECTED]);
  });

  it("passes over trace lines, with or without the thread and time before them", () => {
    const log = [
      INFO,
      `${FLUSH} res 0x1, w 640, h 480, x 0, y 0`,
      `12345@1700000000.123456:${FLUSH} res 0x1, w 640, h 480, x 0, y 0`,
      "4242@1700000000.5:flush",
      SCANOUT,
    ];
    expect(guestErrorLines(log.join("\n"))).toEqual([SCANOUT]);
  });

  it("takes a line that starts with a plain word for a guest error, not for an event", () => {
    const line = "unsupported keyboard cmd=0xab";
    expect(guestErrorLines(`${line}\n`)).toEqual([line]);
    expect(guestErrorLines("flush\n")).toEqual(["flush"]);
  });

  it("gives a line that repeats once, with its count", () => {
    const log = [SCANOUT, REJECTED, SCANOUT, ...DUMP, SCANOUT];
    expect(guestErrorLines(log.join("\n"))).toEqual([
      `${SCANOUT} (3 times)`,
      REJECTED,
    ]);
  });

  it("cuts a long line to 200 characters", () => {
    const line = `bad descriptor: ${"x".repeat(500)}`;
    const [only, ...rest] = guestErrorLines(line);
    expect(only).toBe(line.slice(0, 200));
    expect(only).toHaveLength(200);
    expect(rest).toEqual([]);
  });

  it("quotes at most 20 different lines and counts the rest", () => {
    const lines = Array.from({ length: 25 }, (_, at) => `nic: error ${at}`);
    expect(guestErrorLines(lines.slice(0, 20).join("\n"))).toEqual(
      lines.slice(0, 20),
    );
    expect(guestErrorLines(lines.join("\n"))).toEqual([
      ...lines.slice(0, 20),
      "... and 5 more",
    ]);
  });
});

describe("parseTraceFile", () => {
  it("reads the event names in order, skips blank and comment lines, and keeps a repeat", () => {
    const text = `# the display test\n${INFO}\n\n  ${CREATE} \r\n  # then twice\n${FLUSH}\n${FLUSH}\n`;
    expect(events(text)).toEqual([INFO, CREATE, FLUSH, FLUSH]);
    expect(events("a")).toEqual(["a"]);
    expect(events(`e${"9".repeat(99)}`)).toHaveLength(1);
  });

  it("refuses a line that is no event name, with the file and the line", () => {
    const wrong = [
      "Virtio_gpu_cmd",
      `${FLUSH} # the flush`,
      `${INFO} ${FLUSH}`,
      "9lives",
      "virtio-gpu",
      "-trace",
      `e${"9".repeat(100)}`,
    ];
    for (const line of wrong)
      expect(refused(`${INFO}\n${line}\n`), line).toContain(
        `${FILE}:2: "${line.slice(0, 80)}`,
      );
    expect(refused(`${INFO}\n${FLUSH} # the flush\n`)).toBe(
      `${FILE}:2: "${FLUSH} # the flush" is no trace event name: write one name per line, in lower-case letters, digits and underscores, and a comment on a line of its own`,
    );
  });

  it("quotes only the start of a long refused line", () => {
    const error = refused("A".repeat(300));
    expect(error).toContain(`${FILE}:1: "${"A".repeat(80)}..." is no trace`);
  });

  it("refuses a file that names no event, because it could never fail", () => {
    const none = `${FILE}: no trace event found: the file could never fail`;
    expect(refused("")).toBe(none);
    expect(refused("# nothing yet\n\n")).toBe(none);
  });

  it("takes 32 names and refuses the next one at its line", () => {
    const names = Array.from({ length: 33 }, (_, at) => `event_${at}`);
    expect(events(names.slice(0, 32).join("\n"))).toHaveLength(32);
    expect(refused(`# many\n${names.join("\n")}`)).toBe(
      `${FILE}:34: more than 32 trace events`,
    );
  });
});

describe("traceArgs", () => {
  it("asks QEMU for each event once, in the order of the file", () => {
    expect(traceArgs([INFO, FLUSH, INFO, FLUSH])).toEqual([
      "-trace",
      INFO,
      "-trace",
      FLUSH,
    ]);
    expect(traceArgs([])).toEqual([]);
  });
});

describe("missingTrace", () => {
  const wanted = [INFO, CREATE, FLUSH];

  it("finds the events in order among the other lines of the log", () => {
    const log = [
      ...INTERRUPT_LOG,
      INFO,
      SCANOUT,
      `${CREATE} res 0x1, fmt 0x1, w 640, h 480`,
      `${INFO}\r`,
      `${FLUSH} res 0x1, w 640, h 480, x 0, y 0`,
    ];
    expect(missingTrace(log.join("\n"), wanted)).toBeUndefined();
    expect(missingTrace("", [])).toBeUndefined();
  });

  it("reads an event behind the thread and time QEMU may put first", () => {
    const stamp = "12345@1700000000.123456:";
    const log = wanted.map((event) => `${stamp}${event} res 0x1`);
    expect(missingTrace(log.join("\n"), wanted)).toBeUndefined();
  });

  it("names the first event that is missing, its position and the event before it", () => {
    expect(missingTrace(`${INFO}\n${CREATE} res 0x1\n`, wanted)).toEqual({
      event: FLUSH,
      position: 3,
      after: CREATE,
    });
    expect(missingTrace(INTERRUPT_LOG.join("\n"), wanted)).toEqual({
      event: INFO,
      position: 1,
      after: null,
    });
  });

  it("does not count an event that occurs out of order", () => {
    const log = `${FLUSH} res 0x1\n${INFO}\n${CREATE} res 0x1\n`;
    expect(missingTrace(log, wanted)).toEqual({
      event: FLUSH,
      position: 3,
      after: CREATE,
    });
  });

  it("wants a repeated name once more for each time it is written", () => {
    const twice = [INFO, FLUSH, FLUSH];
    expect(missingTrace(`${INFO}\n${FLUSH} res 0x1\n`, twice)).toEqual({
      event: FLUSH,
      position: 3,
      after: FLUSH,
    });
    const log = `${INFO}\n${FLUSH} res 0x1\n${FLUSH} res 0x2\n`;
    expect(missingTrace(log, twice)).toBeUndefined();
  });

  it("takes neither a longer name nor a guest error line for the event", () => {
    const log = `${FLUSH} res 0x1\nvirtio_gpu_set_scanout: illegal scanout\n`;
    expect(missingTrace(log, ["virtio_gpu_cmd_res"])?.position).toBe(1);
    expect(missingTrace(log, ["virtio_gpu_set_scanout"])?.position).toBe(1);
    expect(missingTrace(log, [FLUSH])).toBeUndefined();
  });
});

describe("matchingTraceEvents", () => {
  const help = [
    FLUSH,
    INFO,
    "pci_cfg_read",
    "",
    "  virtio_gpu_features  \r",
    FLUSH,
    "Usage: -trace [[enable=]<pattern>][,events=<file>]",
  ].join("\n");

  it("lists the names that hold the pattern, sorted and each once", () => {
    expect(matchingTraceEvents(help, "virtio_gpu")).toEqual([
      INFO,
      FLUSH,
      "virtio_gpu_features",
    ]);
    expect(matchingTraceEvents(help, "")).toHaveLength(4);
    expect(matchingTraceEvents(help, "")[0]).toBe("pci_cfg_read");
  });

  it("lists nothing for a pattern no name holds, and no line that is not a name", () => {
    expect(matchingTraceEvents(help, "nvme")).toEqual([]);
    expect(matchingTraceEvents(help, "trace")).toEqual([]);
    expect(matchingTraceEvents("", "virtio")).toEqual([]);
  });

  it("lists at most 200 names", () => {
    const names = Array.from(
      { length: 250 },
      (_, at) => `event_${String(249 - at).padStart(3, "0")}`,
    );
    const listed = matchingTraceEvents(names.join("\n"), "event");
    expect(listed).toHaveLength(200);
    expect(listed[0]).toBe("event_000");
    expect(listed[199]).toBe("event_199");
  });
});
