import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Cli } from "incur";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  registerInventionFrameCommand,
  runFrame,
  type FrameOptions,
} from "../../../src/cli/inventionFrameCommand.js";
import { readPngHeaderDimensions } from "../../../src/domain/pngHeader.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

/** The pixels of a 2x2 frame: red on the diagonal from the top left, blue on the other two. */
const CHECKER_PIXELS = [255, 0, 0, 0, 0, 255, 0, 0, 255, 255, 0, 0];

/** The description of the 2x2 checker frame, as `describeFrame` words it. */
const DESCRIPTION = [
  "frame 2x2, 2 colours",
  "0000ff: 2 px (50.0%), box 0,0 to 1,1, 50% of its box",
  "ff0000: 2 px (50.0%), box 0,0 to 1,1, 50% of its box",
  "map, 2x2 cells, each the colour of its middle pixel: A 0000ff, B ff0000, . other",
  "BA",
  "AB",
];

/** A folder with a 2x2 checker PPM written as `<dir>/shot.ppm`. */
const shot = async () => {
  const dir = await createTestTempDirectory("rea-frame-command-");
  const file = join(dir, "shot.ppm");
  await writeFile(
    file,
    Buffer.concat([Buffer.from("P6\n2 2\n255\n"), Buffer.from(CHECKER_PIXELS)]),
  );
  return { dir, file };
};

/** A file holding `text` in the folder of `dir`, named `name`. */
const fileOf = async (
  dir: string,
  name: string,
  text: string,
): Promise<string> => {
  const path = join(dir, name);
  await writeFile(path, text);
  return path;
};

describe("runFrame", () => {
  it("prints the description of the frame alone when no expectation is given", async () => {
    const { file } = await shot();
    const options: FrameOptions = { ppm: file };
    const result = await runFrame(options);
    expect(result.ok).toBe(true);
    expect(result.text.split("\n")).toEqual(DESCRIPTION);
  });

  it("is ok with an expectation the frame passes", async () => {
    const { dir, file } = await shot();
    const expectFile = await fileOf(
      dir,
      "shot.frame",
      "size 2 2\npixel 0 0 ff0000\npixel 1 1 ff0000\npixel 1 0 0000ff\npixel 0 1 0000ff\n",
    );
    const result = await runFrame({ ppm: file, expect: expectFile });
    expect(result.ok).toBe(true);
    expect(result.text.split("\n")).toEqual(DESCRIPTION);
  });

  it("is not ok with an expectation the frame fails, and prints its lines", async () => {
    const { dir, file } = await shot();
    const expectFile = await fileOf(dir, "shot.frame", "pixel 0 0 00ff00\n");
    const result = await runFrame({ ppm: file, expect: expectFile });
    expect(result.ok).toBe(false);
    expect(result.text.split("\n")).toEqual([
      `${expectFile}:1: pixel 0 0 expected 00ff00 but the frame has ff0000`,
      ...DESCRIPTION,
    ]);
  });

  it("writes the PNG named by --png and names it as the last line", async () => {
    const { dir, file } = await shot();
    const png = join(dir, "shot.png");
    const result = await runFrame({ ppm: file, png });
    expect(result.ok).toBe(true);
    expect(existsSync(png)).toBe(true);
    expect(readPngHeaderDimensions(await readFile(png))).toEqual({
      width: 2,
      height: 2,
    });
    expect(result.text.split("\n")).toEqual([...DESCRIPTION, `wrote ${png}`]);
  });

  it("names the PPM it could not read, and is not ok", async () => {
    const dir = await createTestTempDirectory("rea-frame-command-");
    const missing = join(dir, "none.ppm");
    const result = await runFrame({ ppm: missing });
    expect(result.ok).toBe(false);
    expect(result.text.startsWith(`${missing}: `)).toBe(true);
  });

  it("names the expectation file it could not parse, and is not ok", async () => {
    const { dir, file } = await shot();
    const bad = await fileOf(dir, "bad.frame", "notacheck\n");
    const result = await runFrame({ ppm: file, expect: bad });
    expect(result.ok).toBe(false);
    expect(result.text).toBe(
      `${bad}:1: unknown check "notacheck": write one of size, pixel, rect, count, sha256, tolerance`,
    );
  });

  it("names the PNG it could not write, and is not ok", async () => {
    const { dir, file } = await shot();
    const png = join(dir, "no", "shot.png");
    const result = await runFrame({ ppm: file, png });
    expect(result.ok).toBe(false);
    const lines = result.text.split("\n");
    expect(lines.at(-1)?.startsWith(`${png}: `)).toBe(true);
  });

  it("names the PPM whose pixel data is the wrong size", async () => {
    const dir = await createTestTempDirectory("rea-frame-command-");
    const file = join(dir, "shot.ppm");
    await writeFile(
      file,
      Buffer.concat([
        Buffer.from("P6\n2 2\n255\n"),
        Buffer.from([255, 0, 0, 0, 0, 255, 0, 0, 255]),
      ]),
    );
    const result = await runFrame({ ppm: file });
    expect(result.ok).toBe(false);
    expect(result.text).toBe(
      `${file}: the pixel data is short: 2x2 needs 12 bytes but the file has 9`,
    );
  });

  it("writes the PNG and is not ok when a check fails", async () => {
    const { dir, file } = await shot();
    const bad = await fileOf(dir, "shot.frame", "pixel 0 0 00ff00\n");
    const png = join(dir, "shot.png");
    const result = await runFrame({ ppm: file, expect: bad, png });
    expect(result.ok).toBe(false);
    expect(result.text.split("\n")).toEqual([
      `${bad}:1: pixel 0 0 expected 00ff00 but the frame has ff0000`,
      ...DESCRIPTION,
      `wrote ${png}`,
    ]);
    expect(existsSync(png)).toBe(true);
  });
});

/** Serve one in-process call of the command; `stdout` is what the command itself printed. */
const serve = async (argv: readonly string[]) => {
  const cli = Cli.create("rea-frame", { version: "0", sync: false });
  registerInventionFrameCommand(cli, pino({ level: "silent" }));
  const written: string[] = [];
  const capture = (chunk: unknown): boolean => {
    written.push(String(chunk));
    return true;
  };
  const spy = vi.spyOn(process.stdout, "write").mockImplementation(capture);
  let exitCode = 0;
  try {
    await cli.serve([...argv], {
      env: {},
      exit: (code) => {
        exitCode = code;
      },
      stdout: () => undefined,
    });
  } finally {
    spy.mockRestore();
  }
  return {
    exitCode: exitCode || Number(process.exitCode ?? 0),
    stdout: written.join(""),
  };
};

// cli-boundary files share a worker: a failed command in an earlier file leaves process.exitCode set.
beforeEach(() => {
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = undefined;
});

describe("invention-frame", () => {
  it("exits 0 when the frame passes its expectation", async () => {
    const { dir, file } = await shot();
    const good = await fileOf(dir, "shot.frame", "size 2 2\n");
    const result = await serve([
      "invention-frame",
      "--ppm",
      file,
      "--expect",
      good,
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(`${DESCRIPTION.join("\n")}\n`);
  });

  it("exits 1 when a check fails, after the lines of the run", async () => {
    const { dir, file } = await shot();
    const bad = await fileOf(dir, "shot.frame", "pixel 1 1 00ff00\n");
    const result = await serve([
      "invention-frame",
      "--ppm",
      file,
      "--expect",
      bad,
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout.startsWith(`${bad}:1: `)).toBe(true);
    expect(result.stdout).toContain(
      `${bad}:1: pixel 1 1 expected 00ff00 but the frame has ff0000`,
    );
  });

  it("writes the PNG named by --png and names it as the last line", async () => {
    const { dir, file } = await shot();
    const png = join(dir, "shot.png");
    const result = await serve([
      "invention-frame",
      "--ppm",
      file,
      "--png",
      png,
    ]);
    expect(result.exitCode).toBe(0);
    expect(existsSync(png)).toBe(true);
    expect(result.stdout.trimEnd().split("\n").at(-1)).toBe(`wrote ${png}`);
  });
});
