import { writeFile } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import {
  askMonitor,
  hangSnapshot,
  readSymbols,
} from "../../../src/cli/inventionBootHang.js";
import { parseNm } from "../../../src/domain/invention/inventionBootSymbols.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const PROMPT = "(qemu) ";
/** What a QEMU monitor prints to a new connection: a banner, then its prompt. */
const GREETING = `QEMU 0.0.0 monitor - type 'help' for more information\r\n${PROMPT}`;
const REGISTERS = "info registers";
const CANCELLED = "the QEMU monitor did not answer: the wait was cancelled";

/** The answer of `info registers` with the CPU at `eip`, as the monitor prints it. */
const registers = (eip: string): string =>
  [
    "",
    "CPU#0",
    "EAX=00000000 EBX=00009500 ECX=00000000 EDX=00000000",
    `EIP=${eip} EFL=00000202 [-------] CPL=0 II=0 A20=1 SMM=0 HLT=0`,
    "ES =0010 00000000 ffffffff 00cf9300 DPL=0 DS   [-WA]",
    "",
  ].join("\r\n");

/** The answer of `info pci` for a machine with a virtio GPU. */
const PCI = [
  "  Bus  0, device   0, function 0:",
  "    Host bridge: PCI device 8086:1237",
  "      PCI subsystem 1af4:1100",
  '      id ""',
  "  Bus  0, device   3, function 0:",
  "    Display controller: PCI device 1af4:1050",
  "      BAR1: 32 bit memory at 0xfebf1000 [0xfebf1fff].",
  '      id "gpu0"',
  "",
].join("\r\n");
/** What a snapshot keeps of PCI. */
const PCI_LINES = [
  "Bus  0, device   0, function 0:",
  "Host bridge: PCI device 8086:1237",
  "Bus  0, device   3, function 0:",
  "Display controller: PCI device 1af4:1050",
  "BAR1: 32 bit memory at 0xfebf1000 [0xfebf1fff].",
  'id "gpu0"',
];

const SYMBOLS = parseNm("00101a10 T vgpu_wait_used\n00101b00 T kmain\n");

/** An answer as `askMonitor` returns it: no CRs, no blank ends. */
const plain = (text: string): string => text.replaceAll("\r", "").trim();

/** What a fake monitor prints for one command before its next prompt; undefined to print nothing. */
type Answer = (command: string, connection: Socket) => string | undefined;

interface FakeMonitor {
  readonly dir: string;
  readonly socket: string;
  /** Every command received, in order, without its line end. */
  readonly commands: string[];
}

/** How QEMU's readline echoes a command: cursor moves, the text, an erase, then the line end. */
const echo = (command: string): string =>
  `${"\u001b[D".repeat(command.length)}${command}\u001b[K\r\n`;

/**
 * A QEMU monitor in this process, on a unix socket in a folder of its own. It prints `greeting`
 * to each connection, and for each command the echo, what `answer` gives and the next prompt.
 */
const fakeMonitor = async (
  answer: Answer,
  greeting = GREETING,
): Promise<FakeMonitor> => {
  const dir = await createTestTempDirectory("rea-boot-hang-");
  const socket = join(dir, "m.sock");
  const commands: string[] = [];
  const open: Socket[] = [];
  const server = createServer((connection) => {
    open.push(connection);
    connection.on("error", () => undefined);
    connection.on("data", (data) => {
      const command = data.toString("utf8").trimEnd();
      commands.push(command);
      const said = answer(command, connection);
      if (said === undefined) return;
      connection.write(`${echo(command)}${said}${PROMPT}`);
    });
    connection.write(greeting);
  });
  await new Promise<void>((resolve) => {
    server.listen(socket, resolve);
  });
  onTestFinished(() => {
    for (const connection of open) connection.destroy();
    server.close();
  });
  return { dir, socket, commands };
};

/**
 * Answers the commands of a snapshot: the registers with the CPU at the next address of `eips`
 * (at the last one again when they run out), and the PCI devices.
 */
const answering = (eips: readonly string[]): Answer => {
  let asked = 0;
  return (command) => {
    if (command === "info pci") return PCI;
    if (command !== REGISTERS) return "unknown command\r\n";
    const eip = eips[Math.min(asked, eips.length - 1)] ?? "00000000";
    asked += 1;
    return registers(eip);
  };
};

const silent: Answer = () => undefined;

describe("askMonitor", () => {
  it("sends each command after a prompt and returns each answer without the echo and the CRs", async () => {
    const monitor = await fakeMonitor(answering(["00101a2c"]));
    const asked = await askMonitor(monitor.socket, [REGISTERS, "info pci"], {
      timeoutMs: 5000,
    });
    expect(asked).toEqual({
      ok: true,
      value: [plain(registers("00101a2c")), plain(PCI)],
    });
    expect(monitor.commands).toEqual([REGISTERS, "info pci"]);
  });

  it("waits for the first prompt and returns no answer when nothing is asked", async () => {
    const monitor = await fakeMonitor(silent);
    const asked = await askMonitor(monitor.socket, [], { timeoutMs: 5000 });
    expect(asked).toEqual({ ok: true, value: [] });
    expect(monitor.commands).toEqual([]);
  });

  it("finds a prompt that arrives cut in two behind an answer that arrives in pieces", async () => {
    const monitor = await fakeMonitor((command, connection) => {
      const text = `${echo(command)}${registers("00101a2c")}${PROMPT}`;
      connection.write(text.slice(0, 40));
      setTimeout(() => connection.write(text.slice(40, -4)), 20);
      setTimeout(() => connection.write(text.slice(-4)), 40);
      return undefined;
    });
    const asked = await askMonitor(monitor.socket, [REGISTERS, REGISTERS], {
      timeoutMs: 5000,
    });
    const answer = plain(registers("00101a2c"));
    expect(asked).toEqual({ ok: true, value: [answer, answer] });
  });

  it("keeps at most 16 KiB of one answer", async () => {
    const monitor = await fakeMonitor(() => `${"x".repeat(20_000)}\r\n`);
    const asked = await askMonitor(monitor.socket, ["info qtree"], {
      timeoutMs: 5000,
    });
    if (!asked.ok) throw new Error(asked.error);
    expect(asked.value).toEqual(["x".repeat(16 * 1024)]);
  });

  it("waits between two commands when a gap is given", async () => {
    const monitor = await fakeMonitor(answering(["00101a2c"]));
    const commands = [REGISTERS, REGISTERS, REGISTERS];
    const started = Date.now();
    const asked = await askMonitor(monitor.socket, commands, {
      timeoutMs: 5000,
      gapMs: 150,
    });
    expect(asked.ok).toBe(true);
    expect(Date.now() - started).toBeGreaterThanOrEqual(250);
    expect(monitor.commands).toEqual(commands);
  });
});

describe("askMonitor errors", () => {
  it("says how many answers came when the time limit passes", async () => {
    const mute = await fakeMonitor(silent, "");
    const short = { timeoutMs: 200 };
    const never = await askMonitor(mute.socket, [REGISTERS], short);
    expect(never).toEqual({
      ok: false,
      error: "the monitor gave 0 of 1 answers within 200 ms",
    });
    expect(mute.commands).toEqual([]);
    const once = await fakeMonitor((command) =>
      command === REGISTERS ? registers("00101a2c") : undefined,
    );
    const commands = [REGISTERS, "info pci"];
    // One second, so the first answer is in even on a loaded machine.
    const longer = { timeoutMs: 1000 };
    const half = await askMonitor(once.socket, commands, longer);
    expect(half).toEqual({
      ok: false,
      error: "the monitor gave 1 of 2 answers within 1000 ms",
    });
    expect(once.commands).toEqual(commands);
  });

  it("fails with the socket's error when no monitor listens there", async () => {
    const monitor = await fakeMonitor(silent);
    const missing = join(monitor.dir, "none.sock");
    const asked = await askMonitor(missing, [REGISTERS], { timeoutMs: 5000 });
    expect(asked.ok).toBe(false);
    if (asked.ok) return;
    expect(asked.error).toMatch(
      /^cannot use the QEMU monitor socket .*none\.sock: /u,
    );
  });

  it("fails when the monitor closes its socket before it answers", async () => {
    const monitor = await fakeMonitor((_command, connection) => {
      connection.destroy();
      return undefined;
    });
    const asked = await askMonitor(monitor.socket, [REGISTERS], {
      timeoutMs: 5000,
    });
    expect(asked).toEqual({
      ok: false,
      error: "the QEMU monitor closed its socket before it answered",
    });
  });

  it("stops waiting when the signal is aborted, before or during the wait", async () => {
    const monitor = await fakeMonitor(silent);
    const cancelled = { ok: false, error: "the wait was cancelled" };
    const before = await askMonitor(monitor.socket, [REGISTERS], {
      timeoutMs: 5000,
      signal: AbortSignal.abort(),
    });
    expect(before).toEqual(cancelled);
    expect(monitor.commands).toEqual([]);
    const during = new AbortController();
    setTimeout(() => during.abort(), 100);
    const started = Date.now();
    const asked = await askMonitor(monitor.socket, [REGISTERS], {
      timeoutMs: 5000,
      signal: during.signal,
    });
    expect(asked).toEqual(cancelled);
    expect(Date.now() - started).toBeLessThan(4000);
  });
});

describe("hangSnapshot", () => {
  it("says where the CPU stays, with the symbol, and lists the PCI devices", async () => {
    const monitor = await fakeMonitor(answering(["00101a2c"]));
    const options = { symbols: SYMBOLS, gapMs: 10 };
    expect(await hangSnapshot(monitor.socket, options)).toEqual([
      "hang: the CPU stays at 0x00101a2c (vgpu_wait_used+0x1c), 3 of 3 samples",
      ...PCI_LINES,
    ]);
    expect(monitor.commands).toEqual([
      REGISTERS,
      REGISTERS,
      REGISTERS,
      "info pci",
    ]);
  });

  it("names the function of a loop from samples at different addresses", async () => {
    const eips = ["00101a2c", "00101a30", "00101a2c"];
    const monitor = await fakeMonitor(answering(eips));
    const options = { symbols: SYMBOLS, gapMs: 10 };
    expect(await hangSnapshot(monitor.socket, options)).toEqual([
      "hang: a loop inside vgpu_wait_used (0x00101a2c, 0x00101a30)",
      ...PCI_LINES,
    ]);
  });

  it("takes the number of samples it is told, and leaves the addresses bare without symbols", async () => {
    const monitor = await fakeMonitor(answering(["00101a2c", "00101b08"]));
    const options = { samples: 2, gapMs: 10 };
    const lines = await hangSnapshot(monitor.socket, options);
    expect(lines).toEqual([
      "the CPU was running at the time limit: 0x00101a2c, 0x00101b08",
      ...PCI_LINES,
    ]);
    expect(monitor.commands).toHaveLength(3);
  });

  it("quotes an answer that names no instruction pointer", async () => {
    const monitor = await fakeMonitor((command) =>
      command === "info pci" ? PCI : "unknown command: 'info'\r\n",
    );
    expect(await hangSnapshot(monitor.socket, { gapMs: 10 })).toEqual([
      "the QEMU monitor's answer to info registers names no instruction pointer; it said: unknown command: 'info'",
      ...PCI_LINES,
    ]);
  });

  it("gives one line within the time limit when the monitor never answers", async () => {
    const monitor = await fakeMonitor(silent, "");
    const started = Date.now();
    expect(await hangSnapshot(monitor.socket, { timeoutMs: 300 })).toEqual([
      "the QEMU monitor did not answer: the monitor gave 0 of 4 answers within 300 ms",
    ]);
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it("gives one line when the signal is aborted, before or during the wait", async () => {
    const monitor = await fakeMonitor(silent);
    const before = AbortSignal.abort();
    const early = await hangSnapshot(monitor.socket, { signal: before });
    expect(early).toEqual([CANCELLED]);
    const during = new AbortController();
    setTimeout(() => during.abort(), 100);
    const late = await hangSnapshot(monitor.socket, { signal: during.signal });
    expect(late).toEqual([CANCELLED]);
  });

  it("gives one line when no monitor listens on the socket", async () => {
    const monitor = await fakeMonitor(silent);
    const lines = await hangSnapshot(join(monitor.dir, "none.sock"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^the QEMU monitor did not answer: cannot use the QEMU monitor socket .*none\.sock: /u,
    );
  });
});

/** Prints three symbols when called as `nm -n -- <image>`, and fails for any other call. */
const THREE_SYMBOLS =
  'const [flag, dashes, image] = process.argv.slice(2); if (flag !== "-n" || dashes !== "--" || !String(image).endsWith("kernel.elf")) process.exit(2); process.stdout.write("00100000 T _start\\n00101a10 T vgpu_wait_used\\n00101b00 T kmain\\n");';

/** A folder with an executable node script that stands in for `nm`, and the path of an image. */
const site = async (body: string) => {
  const dir = await createTestTempDirectory("rea-boot-symbols-");
  // The .cjs name keeps the script CommonJS wherever the temp folder is.
  const nm = join(dir, "nm-fake.cjs");
  await writeFile(nm, `#!${process.execPath}\n${body}\n`, { mode: 0o755 });
  return { dir, nm, image: join(dir, "kernel.elf") };
};

describe("readSymbols", () => {
  it("reads the code symbols that nm -n prints for the image", async () => {
    const { nm, image } = await site(THREE_SYMBOLS);
    expect(await readSymbols(image, { nm })).toEqual({
      addresses: [0x100000n, 0x101a10n, 0x101b00n],
      names: ["_start", "vgpu_wait_used", "kmain"],
    });
  });

  it("gives nothing when the program does not exist", async () => {
    const { dir, image } = await site(THREE_SYMBOLS);
    const nm = join(dir, "no-such-nm");
    expect(await readSymbols(image, { nm })).toBeUndefined();
  });

  it("gives nothing when nm fails or prints no code symbol", async () => {
    const failing = await site(
      'process.stderr.write("nm: no symbols\\n"); process.exit(1);',
    );
    const failed = await readSymbols(failing.image, { nm: failing.nm });
    expect(failed).toBeUndefined();
    const bare = await site(
      'process.stdout.write("00104000 D table\\n         U missing\\n");',
    );
    expect(await readSymbols(bare.image, { nm: bare.nm })).toBeUndefined();
  });

  it("gives nothing when nm runs past its time limit", async () => {
    const { nm, image } = await site("setTimeout(() => {}, 60000);");
    const started = Date.now();
    const symbols = await readSymbols(image, { nm, timeoutMs: 300 });
    expect(symbols).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});
