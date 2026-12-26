/**
 * The log QEMU's TCG writes with `-d int,cpu_reset -D <file>`. The lines read here:
 *   check_exception old: 0xffffffff new 0xe
 *        0: v=0e e=0002 i=0 cpl=0 IP=0008:00100123 pc=00100123 SP=0010:00104ff0 CR2=00000000
 *   Servicing hardware INT=0x20
 *   Triple fault
 *   CPU Reset (CPU 0)
 * `check_exception` is written when an exception is raised: `old` is the exception still being
 * delivered (0xffffffff for none), and `old: 0x8` makes it a triple fault. A record (`v=` vector,
 * `e=` error code) is written when an exception or interrupt is delivered in protected mode: `i=1`
 * marks an `int n` instruction, and `Servicing hardware INT` sits right above the record of an
 * interrupt request. QEMU logs a reset or two of its own at startup.
 */
const CHECK = /check_exception old: 0x([0-9a-f]{1,8}) new 0x([0-9a-f]{1,8})/iu;
const RECORD = /(?:^|\s)v=([0-9a-f]{1,8})\s+e=([0-9a-f]{1,8})\b/iu;
const SOFTWARE = /\si=1(?:\s|$)/u;
const IP = /\bIP=[0-9a-f]{1,8}:([0-9a-f]{1,16})\b/iu;
const CR2 = /\bCR2=([0-9a-f]{1,16})\b/iu;
const HARDWARE = /Servicing hardware INT=0x([0-9a-f]{1,8})/iu;
const TRIPLE = /\btriple fault\b/iu;
const RESET = /\bCPU Reset\b/iu;

/** Most lines in a summary. A run of faults too long for it keeps two from its start, the rest from its end. */
const MAX_LINES = 8;
const HEAD_FAULTS = 2;
/** Lines and characters returned of a log in which nothing is recognised. */
const TAIL_LINES = 20;
const TAIL_CHARS = 2000;

const DOUBLE_FAULT = 0x08;
/** Vectors from here up are external interrupts such as timer ticks, which are normal. */
const FIRST_EXTERNAL_VECTOR = 0x20;
/** The exceptions for which the CPU pushes an error code. */
const WITH_ERROR_CODE = new Set([8, 10, 11, 12, 13, 14, 17, 21]);

/** Names of exception vectors 0 to 21, in order; 22 to 31 are reserved and stay unnamed. */
const VECTOR_NAMES: readonly string[] = [
  "divide error,debug,non-maskable interrupt,breakpoint,overflow",
  "bound range exceeded,invalid opcode,device not available,double fault",
  "coprocessor segment overrun,invalid TSS,segment not present",
  "stack-segment fault,general protection fault,page fault,reserved",
  "x87 floating-point error,alignment check,machine check",
  "SIMD floating-point exception,virtualization exception",
  "control protection exception",
].flatMap((row) => row.split(","));

const NO_FAULT = "no CPU exception or triple fault in the QEMU log";
const REMAP = "remap the PIC to vectors 0x20 and up before enabling interrupts";
const UNDELIVERED =
  "a double fault means the CPU could not enter the handler of the exception before it: check that the IDT is loaded (lidt), that its gate for that vector is present with the kernel code selector, and that the IDT and the stack are mapped";

/** A fault as text, and how many times in a row the log shows it. */
interface Fault {
  readonly text: string;
  readonly times: number;
}

/** What has been read of the log so far. */
interface Chain {
  /** Faults in order, repeats merged; of a long run only the first and last {@link MAX_LINES}. */
  readonly faults: readonly Fault[];
  /** All faults seen, repeats included. */
  readonly total: number;
  /** Vector of a check_exception line whose record has not come yet. */
  readonly pending: number | undefined;
  /** Vector of a `Servicing hardware INT` line directly above the current line. */
  readonly hardware: number | undefined;
  readonly doubleFault: boolean;
  readonly triple: boolean;
  /** A CPU reset came after a fault, which ends the chain. */
  readonly reset: boolean;
  /** Some line was understood, fault or not. */
  readonly recognised: boolean;
}

const START: Chain = {
  faults: [],
  total: 0,
  pending: undefined,
  hardware: undefined,
  doubleFault: false,
  triple: false,
  reset: false,
  recognised: false,
};

/** The number a pattern captured as hex digits. */
const value = (digits: string | undefined): number =>
  Number.parseInt(digits ?? "", 16);

const hex = (amount: number, width: number): string =>
  `0x${amount.toString(16).padStart(width, "0")}`;

const named = (vector: number): string => {
  const name = VECTOR_NAMES[vector];
  return name === undefined ? hex(vector, 2) : `${hex(vector, 2)} (${name})`;
};

/** Add a fault: one equal to the last only raises its count, and a long run loses its middle. */
const add = (chain: Chain, text: string): Chain => {
  const last = chain.faults.at(-1);
  const total = chain.total + 1;
  if (last !== undefined && last.text === text) {
    const merged = { text, times: last.times + 1 };
    return { ...chain, total, faults: chain.faults.with(-1, merged) };
  }
  const faults = [...chain.faults, { text, times: 1 }];
  const kept =
    faults.length > 2 * MAX_LINES
      ? [...faults.slice(0, MAX_LINES), ...faults.slice(MAX_LINES + 1)]
      : faults;
  return { ...chain, total, faults: kept };
};

/** A check_exception line whose record never came still names an exception. */
const flushed = (chain: Chain): Chain => {
  const { pending } = chain;
  if (pending === undefined) return chain;
  return add({ ...chain, pending: undefined }, `exception ${named(pending)}`);
};

/** A delivered exception: vector and name, where it happened, then its error code and CR2. */
const exceptionText = (line: string, vector: number, code: number): string => {
  const ip = IP.exec(line)?.[1];
  const cr2 = CR2.exec(line)?.[1];
  const where =
    ip === undefined
      ? ""
      : ` at ${ip.length > 8 ? "RIP" : "EIP"} 0x${ip.toLowerCase()}`;
  const withCode = WITH_ERROR_CODE.has(vector) || code !== 0;
  return [
    `exception ${named(vector)}${where}`,
    ...(withCode ? [`error code ${hex(code, 4)}`] : []),
    ...(cr2 === undefined ? [] : [`CR2 0x${cr2.toLowerCase()}`]),
  ].join(", ");
};

/** A record is a fault unless it is an `int n` instruction or an external interrupt. */
const afterRecord = (
  chain: Chain,
  line: string,
  record: RegExpExecArray,
  hardware: number | undefined,
): Chain => {
  const vector = value(record[1]);
  const seen = { ...chain, recognised: true };
  if (SOFTWARE.test(line) || vector >= FIRST_EXTERNAL_VECTOR) return seen;
  if (hardware === vector)
    return add(
      seen,
      `interrupt request on exception vector ${hex(vector, 2)} (${REMAP})`,
    );
  const doubleFault = chain.doubleFault || vector === DOUBLE_FAULT;
  return add(
    { ...seen, pending: undefined, doubleFault },
    exceptionText(line, vector, value(record[2])),
  );
};

/** Read one line of the log into the chain. After a triple fault only a reset is looked for. */
const step = (chain: Chain, line: string): Chain => {
  const servicing = HARDWARE.exec(line);
  if (servicing !== null)
    return { ...chain, recognised: true, hardware: value(servicing[1]) };
  const { hardware } = chain;
  const base: Chain =
    hardware === undefined ? chain : { ...chain, hardware: undefined };
  if (RESET.test(line)) {
    // QEMU's own resets at startup come before any fault and do not end a chain.
    const before = flushed(base);
    const reset = before.total > 0 || before.triple;
    return { ...before, recognised: true, reset };
  }
  if (base.triple) return base;
  if (TRIPLE.test(line))
    return { ...flushed(base), recognised: true, triple: true };
  const check = CHECK.exec(line);
  if (check !== null) {
    // `old: 0x8` means the double fault could not be delivered either: a triple fault.
    const before = { ...flushed(base), recognised: true };
    return value(check[1]) === DOUBLE_FAULT
      ? { ...before, triple: true }
      : { ...before, pending: value(check[2]) };
  }
  const record = RECORD.exec(line);
  return record === null ? base : afterRecord(base, line, record, hardware);
};

const quoted = ({ text, times }: Fault): string =>
  times > 1 ? `${text} (${times} times)` : text;

const ending = (chain: Chain): string | undefined => {
  if (chain.triple)
    return chain.reset ? "a triple fault and CPU reset" : "a triple fault";
  return chain.reset ? "a CPU reset" : undefined;
};

/** The lines of a summary: the faults, how the chain ended, and what a double fault calls for. */
const render = (chain: Chain): string[] => {
  const end = ending(chain);
  const advice = chain.doubleFault || chain.triple ? [UNDELIVERED] : [];
  const room = MAX_LINES - advice.length - (end === undefined ? 0 : 1);
  const { faults } = chain;
  const whole = faults.length <= room;
  const head = whole ? faults : faults.slice(0, HEAD_FAULTS);
  const tail = whole ? [] : faults.slice(HEAD_FAULTS + 1 - room);
  const hidden = [...head, ...tail].reduce(
    (left, fault) => left - fault.times,
    chain.total,
  );
  const parts = [
    ...head.map(quoted),
    ...(hidden > 0 ? [`${hidden} more exceptions`] : []),
    ...tail.map(quoted),
    ...(end === undefined ? [] : [end]),
  ];
  return [
    ...parts.map((part, at) => (at === 0 ? part : `then ${part}`)),
    ...advice,
  ];
};

/** The end of a log in which nothing was recognised, as it is. */
const lastLines = (log: string): string => {
  const lines = log.trimEnd().split("\n");
  const text = lines.slice(-TAIL_LINES).join("\n");
  return text.slice(-TAIL_CHARS);
};

/**
 * Why a kernel stopped, from the text of a QEMU `-d int,cpu_reset` log: the CPU exceptions up to the
 * first triple fault or reset, each with its vector name, address, error code and CR2, then how the
 * chain ended, in at most {@link MAX_LINES} lines. External interrupts (vectors 0x20 and up), `int n`
 * instructions and a reset with no fault before it are left out: QEMU logs such resets at startup,
 * and a reboot the guest asks for looks the same. Never throws: a log without a fault says so, and
 * a text in which nothing is recognised comes back as its last {@link TAIL_LINES} lines. Only the
 * first chain is read. Of a large log the harness passes the first and the last 1 MiB, with an
 * empty line where the middle was.
 */
export const qemuFaultSummary = (log: string): string => {
  let chain = START;
  for (const line of log.split("\n")) {
    chain = step(chain, line);
    if (chain.reset) break;
  }
  chain = flushed(chain);
  if (chain.total > 0 || chain.triple) return render(chain).join("\n");
  return chain.recognised ? NO_FAULT : lastLines(log);
};
