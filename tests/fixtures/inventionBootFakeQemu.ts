import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { BootOptions } from "../../src/cli/inventionBootCommandSetup.js";
import { createTestTempDirectory } from "./temporaryDirectory.js";

/**
 * A fake QEMU. Its "kernel" is a multiboot header followed by a JSON list of steps, run in order:
 * `write` prints a text as it is, `print` and `stderr` write a line, `flood` prints one line of
 * that many characters, `argv` prints the arguments between ARGS and END, `draw` sets what the
 * display shows, `log` writes the debug log, `frame` prints a frame request and waits for a byte
 * of serial input, `hang` never ends, `exit` ends with a status. Given a monitor socket, it
 * listens there and answers `screendump <file>` by writing the display as a PPM. It ends by
 * itself after a minute.
 */
const FAKE_QEMU = String.raw`#!${process.execPath}
const fs = require("node:fs");
const net = require("node:net");
setTimeout(() => process.exit(98), 60000).unref();
const argv = process.argv.slice(2);
const after = (flag) => argv[argv.indexOf(flag) + 1];
const program = fs.readFileSync(after("-kernel")).subarray(12);
const steps = JSON.parse(program.toString("utf8"));
let display = null;
let resume = null;
const picture = ({ width, height, color }) =>
  Buffer.concat([
    Buffer.from("P6\n" + width + " " + height + "\n255\n"),
    Buffer.alloc(width * height * 3, Buffer.from(color, "hex")),
  ]);
const server = net.createServer((socket) => {
  socket.on("error", () => {});
  socket.on("data", (data) => {
    const command = String(data);
    const file = /^screendump "?([^"\n]+)"?\n$/.exec(command);
    const dumped = file !== null && display !== null;
    if (dumped) fs.writeFileSync(file[1], display);
    const said = dumped ? "" : "Error: nothing to dump\r\n";
    socket.write(command.trimEnd() + "\r\n" + said + "(qemu) ");
  });
  socket.write("QEMU 0.0.0 monitor - type 'help' for more information\r\n(qemu) ");
});
process.stdin.on("data", () => {
  const go = resume;
  resume = null;
  if (go !== null) go();
});
const run = (at) => {
  const step = steps[at];
  if (step === undefined || "exit" in step) {
    const status = step === undefined ? 0 : step.exit;
    process.stdout.write("", () => process.exit(status));
    return;
  }
  if ("hang" in step) {
    setTimeout(() => process.exit(99), 30000);
    return;
  }
  if ("write" in step) process.stdout.write(step.write);
  if ("print" in step) process.stdout.write(step.print + "\n");
  if ("stderr" in step) process.stderr.write(step.stderr + "\n");
  if ("flood" in step) process.stdout.write("x".repeat(step.flood) + "\n");
  if ("argv" in step) process.stdout.write("ARGS " + argv.join(" ") + " END\n");
  if ("draw" in step) display = picture(step.draw);
  if ("log" in step) fs.writeFileSync(after("-D"), step.log);
  if ("frame" in step) {
    resume = () => run(at + 1);
    process.stdout.write("FRAME " + step.frame + "\n");
    return;
  }
  run(at + 1);
};
const monitor = argv.includes("-monitor")
  ? after("-monitor").slice("unix:".length).split(",server=")[0]
  : null;
if (monitor === null) run(0);
else server.listen(monitor, () => run(0));
`;

/** One step of the fake emulator: the keys of the object are the steps the script reads. */
export type FakeQemuStep = Record<string, unknown>;

/** A folder with the fake emulator, a kernel that runs its steps, and the options of a call. */
export interface FakeQemuSite {
  /** The folder of the site; the work directory of a run is made under it. */
  readonly dir: string;
  /** The emulator: a Node script that runs the steps of its kernel. */
  readonly qemu: string;
  /** The kernel image: a multiboot header followed by the JSON list of steps. */
  readonly kernel: string;
  /** Writes `name` in the folder and gives its path. */
  readonly file: (name: string, text: string) => Promise<string>;
  /** The options of a call on this folder, with `extra` over the defaults. */
  readonly options: (extra?: Partial<BootOptions>) => BootOptions;
}

const MAGIC = 0x1badb002;
const ADDRESS_FIELDS = 0x0001_0000;

/** The smallest image the multiboot check accepts: a header that carries its own load addresses. */
const header = (): Buffer => {
  const image = Buffer.alloc(12);
  image.writeUInt32LE(MAGIC, 0);
  image.writeUInt32LE(ADDRESS_FIELDS, 4);
  image.writeUInt32LE(2 ** 32 - MAGIC - ADDRESS_FIELDS, 8);
  return image;
};

/** A folder with the fake emulator and a kernel that makes it run `steps`. */
export const fakeQemuSite = async (
  steps: readonly FakeQemuStep[],
): Promise<FakeQemuSite> => {
  const dir = await createTestTempDirectory("rea-boot-");
  // The .cjs name keeps the script CommonJS wherever the temp folder is, also inside an ES-module package.
  const qemu = join(dir, "qemu-fake.cjs");
  await writeFile(qemu, FAKE_QEMU, { mode: 0o755 });
  const program = Buffer.from(JSON.stringify(steps));
  const kernel = join(dir, "kernel.elf");
  await writeFile(kernel, Buffer.concat([header(), program]));
  const file = async (name: string, text: string): Promise<string> => {
    await writeFile(join(dir, name), text);
    return join(dir, name);
  };
  const options = (extra: Partial<BootOptions> = {}): BootOptions => ({
    kernel,
    name: "kernel",
    qemu,
    frame: [],
    timeoutMs: 20_000,
    successStatus: 1,
    debugLog: false,
    workDir: join(dir, "work"),
    ...extra,
  });
  return { dir, qemu, kernel, file, options };
};
