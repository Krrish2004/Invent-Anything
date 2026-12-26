import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  parseFrameOptions,
  prepareBoot,
  type BootOptions,
  type BootSetup,
} from "../../../src/cli/inventionBootCommandSetup.js";
import {
  BOOT_FRAMES_START,
  feedBootFrames,
} from "../../../src/domain/invention/inventionBootRun.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const MAGIC = 0x1badb002;
const ADDRESS_FIELDS = 0x0001_0000;

/** The smallest image the multiboot check accepts: a header that carries its own load addresses. */
const multibootImage = (): Buffer => {
  const image = Buffer.alloc(12);
  image.writeUInt32LE(MAGIC, 0);
  image.writeUInt32LE(ADDRESS_FIELDS, 4);
  image.writeUInt32LE(2 ** 32 - MAGIC - ADDRESS_FIELDS, 8);
  return image;
};

/** A folder with a loadable kernel image, and the options of a call that names it. */
const site = async () => {
  const dir = await createTestTempDirectory("rea-boot-setup-");
  const kernel = join(dir, "kernel.elf");
  await writeFile(kernel, multibootImage());
  const file = async (name: string, text: string): Promise<string> => {
    await writeFile(join(dir, name), text);
    return join(dir, name);
  };
  const options = (extra: Partial<BootOptions> = {}): BootOptions => ({
    kernel,
    name: "kernel",
    qemu: "qemu-system-i386",
    frame: [],
    timeoutMs: 20_000,
    successStatus: 1,
    debugLog: false,
    workDir: join(dir, "work"),
    ...extra,
  });
  return { dir, kernel, file, options };
};

/** The error of a call that must be refused. */
const refusal = async (options: BootOptions): Promise<string> => {
  const setup = await prepareBoot(options);
  if (setup.ok) throw new Error("the call was accepted");
  return setup.error;
};

/** The setup of a call that must be accepted. */
const accepted = async (options: BootOptions): Promise<BootSetup> => {
  const setup = await prepareBoot(options);
  if (!setup.ok) throw new Error(setup.error);
  return setup.value;
};

describe("parseFrameOptions", () => {
  it("maps each frame name to its expectation file, and keeps an equals sign of the path", () => {
    const parsed = parseFrameOptions(["shot=a.frame", "x_1-b=a=b.frame"]);
    if (!parsed.ok) throw new Error(parsed.error);
    expect([...parsed.value]).toEqual([
      ["shot", "a.frame"],
      ["x_1-b", "a=b.frame"],
    ]);
    expect(parseFrameOptions([])).toEqual({ ok: true, value: new Map() });
  });

  it("refuses a value that is not <name>=<file> with a legal frame name", () => {
    const long = `${"n".repeat(65)}=a.frame`;
    for (const value of ["shot", "=a.frame", "shot=", "bad name=a", long]) {
      const parsed = parseFrameOptions([value]);
      expect(parsed.ok, value).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.error).toContain(
        `--frame ${JSON.stringify(value)} must be <name>=<file>`,
      );
    }
  });

  it("refuses a frame name given twice", () => {
    expect(parseFrameOptions(["shot=a.frame", "shot=b.frame"])).toEqual({
      ok: false,
      error: "--frame names the frame shot twice",
    });
  });

  it("takes exactly the frame names a kernel can request", () => {
    // The name grammar is written twice, here and in the request reader; the two must not drift.
    const names = ["a", "x_1-b", "n".repeat(64), "n".repeat(65), "a.b"];
    for (const name of [...names, "bad name", "shöt"]) {
      const step = feedBootFrames(BOOT_FRAMES_START, `FRAME ${name}\n`);
      const requested = step.requests[0]?.kind === "capture";
      expect(parseFrameOptions([`${name}=f`]).ok, name).toBe(requested);
    }
    expect(parseFrameOptions(["a=f"]).ok).toBe(true);
    expect(parseFrameOptions(["a.b=f"]).ok).toBe(false);
  });
});

describe("prepareBoot refusals", () => {
  it("refuses a call that checks neither serial lines nor a frame", async () => {
    const { options } = await site();
    expect(await refusal(options())).toMatch(/^give --expect or --frame: /u);
  });

  it("refuses a kernel image the multiboot check refuses, with the file and the message of the check", async () => {
    const { kernel, file, options } = await site();
    await writeFile(kernel, "not a kernel image");
    const expect_ = await file("boot.expect", "ok\n");
    const error = await refusal(options({ expect: expect_ }));
    expect(error).toContain(`${kernel}: The kernel image is not an ELF file`);
  });

  it("says which kernel image, expect file or frame file cannot be read", async () => {
    const { dir, file, options } = await site();
    const missing = join(dir, "missing");
    const expect_ = await file("boot.expect", "ok\n");
    const noKernel = options({ kernel: missing, expect: expect_ });
    expect(await refusal(noKernel)).toContain(
      `cannot read the kernel image ${missing}: `,
    );
    const noExpect = options({ expect: missing });
    expect(await refusal(noExpect)).toContain(
      `cannot read the expect file ${missing}: `,
    );
    const noFrame = options({ frame: [`shot=${missing}`] });
    expect(await refusal(noFrame)).toContain(
      `cannot read the expectation of frame shot, ${missing}: `,
    );
  });

  it("reports every refused line of the argument file with the file", async () => {
    const { file, options } = await site();
    const expect_ = await file("boot.expect", "ok\n");
    const argsFile = await file("boot.qemu", "-m\n64\n-kernel\n-m 64\n");
    const error = await refusal(options({ expect: expect_, argsFile }));
    const lines = error.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain(`${argsFile}: line 3: `);
    expect(lines[1]).toContain(`${argsFile}: line 4: one argument per line`);
  });

  it("gives the first bad line of a frame expectation file", async () => {
    const { file, options } = await site();
    const path = await file("shot.frame", "size 4 2\npixel 0 0 red\n");
    const error = await refusal(options({ frame: [`shot=${path}`] }));
    expect(error).toContain(`${path}:2: `);
  });

  it("refuses a work directory whose monitor socket path is too long, and does not make it", async () => {
    const { dir, file, options } = await site();
    const frame = [`shot=${await file("shot.frame", "size 4 2\n")}`];
    const workDir = join(dir, "w".repeat(120));
    const error = await refusal(options({ frame, workDir }));
    expect(error).toContain("the monitor socket path is");
    expect(existsSync(workDir)).toBe(false);
  });
});

describe("prepareBoot", () => {
  it("builds a guest archive and refuses a second initrd in the argument file", async () => {
    const { file, options } = await site();
    const expect_ = await file("boot.expect", "ok\n");
    const image = await file("boot.image", "file /etc/project package.json\n");
    const setup = await accepted(options({ expect: expect_, image }));
    const initrd = join(setup.workDir, "initrd.cpio");
    const index = setup.args.indexOf("-initrd");
    expect(setup.args.slice(index, index + 2)).toEqual(["-initrd", initrd]);
    expect((await readFile(initrd)).subarray(0, 6).toString()).toBe("070701");
    const argsFile = await file("boot.qemu", "--initrd\nexternal.img\n");
    expect(
      await refusal(options({ expect: expect_, image, argsFile })),
    ).toContain("--image builds the initrd");
  });
  it("sets up a monitor and a guest error log for a serial-only test", async () => {
    const { kernel, file, options } = await site();
    const expect_ = await file("boot.expect", "one\ntwo\n");
    const argsFile = await file("boot.qemu", "# memory\n-m\n64\n");
    const setup = await accepted(options({ expect: expect_, argsFile }));
    expect(setup.args.slice(0, 2)).toEqual(["-kernel", kernel]);
    expect(setup.args.slice(-2)).toEqual(["-m", "64"]);
    expect(setup.args).toContain("-monitor");
    expect(setup.args).toContain("guest_errors");
    expect(setup.expectText).toBe("one\ntwo\n");
    expect(setup.frames.size).toBe(0);
    expect(setup.monitorSocket).toBe(join(setup.workDir, "monitor.sock"));
    expect(setup.debugLog).toBe(join(setup.workDir, "qemu.log"));
    expect(existsSync(setup.workDir)).toBe(true);
  });

  it("names a monitor socket for frames and a log for --debug-log, both in the work directory", async () => {
    const { file, options } = await site();
    const path = await file("shot.frame", "# the size\nsize 4 2\n");
    const frame = [`shot=${path}`];
    const setup = await accepted(options({ frame, debugLog: true }));
    expect(setup.expectText).toBeNull();
    expect(setup.frames.get("shot")).toMatchObject({ file: path });
    const socket = join(setup.workDir, "monitor.sock");
    const log = join(setup.workDir, "qemu.log");
    expect(setup.monitorSocket).toBe(socket);
    expect(setup.debugLog).toBe(log);
    const monitor = setup.args[setup.args.indexOf("-monitor") + 1];
    expect(monitor).toBe(`unix:${socket},server=on,wait=off`);
    expect(setup.args[setup.args.indexOf("-D") + 1]).toBe(log);
    expect(setup.args).toContain("guest_errors,int,cpu_reset");
  });

  it("can boot without the monitor when its socket path will not fit", async () => {
    const { dir, file, options } = await site();
    const expect_ = await file("boot.expect", "ok\n");
    const workDir = join(dir, "w".repeat(120));
    const setup = await accepted(options({ expect: expect_, workDir }));
    expect(setup.monitorSocket).toBeNull();
    expect(setup.args).not.toContain("-monitor");
  });

  it("removes the socket and the log an earlier run left in the work directory", async () => {
    const { dir, file, options } = await site();
    const frame = [`shot=${await file("shot.frame", "size 4 2\n")}`];
    await mkdir(join(dir, "work"));
    for (const name of ["monitor.sock", "qemu.log", "shot.ppm"])
      await writeFile(join(dir, "work", name), "stale");
    await accepted(options({ frame, debugLog: true }));
    expect(existsSync(join(dir, "work", "monitor.sock"))).toBe(false);
    expect(existsSync(join(dir, "work", "qemu.log"))).toBe(false);
    expect(existsSync(join(dir, "work", "shot.ppm"))).toBe(true);
  });

  it("spells a work directory under the current directory relative to it, which keeps the socket path short", async () => {
    const { dir, file, options } = await site();
    const frame = [`shot=${await file("shot.frame", "size 4 2\n")}`];
    const before = process.cwd();
    process.chdir(dir);
    try {
      const setup = await accepted(options({ frame }));
      expect(setup.workDir).toBe("work");
      expect(setup.monitorSocket).toBe(join("work", "monitor.sock"));
    } finally {
      process.chdir(before);
    }
  });

  it("spells the current directory as a dot, so the socket path is the socket's name alone", async () => {
    const { dir, file, options } = await site();
    const frame = [`shot=${await file("shot.frame", "size 4 2\n")}`];
    const before = process.cwd();
    process.chdir(dir);
    try {
      const relative = await accepted(options({ frame, workDir: "." }));
      expect(relative.workDir).toBe(".");
      expect(relative.monitorSocket).toBe("monitor.sock");
      const absolute = await accepted(options({ frame, workDir: dir }));
      expect(absolute.workDir).toBe(".");
      expect(absolute.monitorSocket).toBe("monitor.sock");
    } finally {
      process.chdir(before);
    }
  });
});
