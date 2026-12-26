import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

import type { BootReport } from "../domain/invention/inventionBootReport.js";
import { readBoundedFileBytes } from "../process/BoundedFileBytes.js";
import { withBootFile } from "./inventionBootFiles.js";
import type { BootRun } from "./inventionBootRunner.js";

const LOG_KEPT_BYTES = 1024 * 1024;

const keepLog = async (source: string, target: string): Promise<void> => {
  const head = await withBootFile(source, async (handle) => {
    const { size } = await handle.stat();
    return readBoundedFileBytes(handle, LOG_KEPT_BYTES, {
      expectedSize: Math.min(size, LOG_KEPT_BYTES),
    });
  });
  if (head === undefined)
    throw new Error("could not read the start of QEMU's log");
  await writeFile(target, head);
  if (resolve(source) !== resolve(target)) await rm(source, { force: true });
};

export const keepBootFailure = async (
  directory: string,
  log: string,
  run: BootRun,
  render: (retained: string) => BootReport,
): Promise<BootReport> => {
  const retained: string[] = [];
  const problems: string[] = [];
  const keep = async (
    path: string,
    write: () => Promise<void>,
  ): Promise<void> => {
    try {
      await write();
      retained.push(basename(path));
    } catch (cause) {
      if (path === log && (cause as NodeJS.ErrnoException).code === "ENOENT")
        return;
      const reason = cause instanceof Error ? cause.message : String(cause);
      problems.push(`could not retain ${path}: ${reason}`);
    }
  };
  await mkdir(directory, { recursive: true }).catch((cause: unknown) => {
    problems.push(`could not create ${directory}: ${String(cause)}`);
  });
  const frames = run.frameArtifacts ?? [];
  const frameNames = new Set(frames.map((file) => basename(file)));
  const textPath = (name: string): string => {
    let file = `${name}.txt`;
    while (frameNames.has(file)) file = `boot-${file}`;
    return join(directory, file);
  };
  const serial = textPath("serial");
  await keep(serial, () => writeFile(serial, run.serial));
  const target = join(directory, "qemu.log");
  await keep(log, () => keepLog(log, target));
  for (const source of frames) {
    const path = join(directory, basename(source));
    await keep(path, async () => {
      if (resolve(source) !== resolve(path)) await copyFile(source, path);
    });
  }
  const reportPath = textPath("report");
  const note = (files: readonly string[]): string =>
    [
      ...(files.length === 0
        ? []
        : [`kept in ${directory}: ${files.join(", ")}`]),
      ...problems,
    ].join("\n");
  const report = render(note([basename(reportPath), ...retained]));
  try {
    await writeFile(reportPath, `${report.lines.join("\n")}\n`);
    return report;
  } catch (cause) {
    problems.push(`could not retain ${reportPath}: ${String(cause)}`);
    return render(note(retained));
  }
};
