import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";

import { err, ok, type Result } from "../domain/result.js";
import { BOOT_INPUT_BYTES } from "./inventionBootFiles.js";
import { buildGuestImage } from "./inventionImageBuild.js";

export interface BootImageOptions {
  readonly image?: string | undefined;
  readonly imageCc?: string | undefined;
}

export const bootImagePath = (
  kernel: string,
  workDir: string,
  extra: readonly string[],
): Result<string, string> => {
  if (extra.some((arg) => /^--?initrd(?:=|$)/u.test(arg)))
    return err(
      "--image builds the initrd: remove -initrd and its value from the QEMU argument file",
    );
  const path = join(workDir, "initrd.cpio");
  if (path.includes(","))
    return err(
      "QEMU splits initrd paths on commas: choose a --work-dir without commas",
    );
  if (resolve(path) === resolve(kernel))
    return err(
      "the initrd output would replace the kernel image: choose another --work-dir",
    );
  return ok(path);
};

export const buildBootImage = async (
  options: BootImageOptions & { readonly timeoutMs: number },
  workDir: string,
  out: string,
  signal?: AbortSignal,
): Promise<Result<void, string>> => {
  const { image, imageCc, timeoutMs } = options;
  if (image === undefined) return ok(undefined);
  try {
    const manifest = await stat(image);
    if (!manifest.isFile() || manifest.size > BOOT_INPUT_BYTES)
      return err(
        `image failed: ${image} must be a regular file of at most ${BOOT_INPUT_BYTES} bytes`,
      );
  } catch (cause) {
    return err(
      `image failed: cannot read the manifest ${image}: ${String(cause)}`,
    );
  }
  const deadline = AbortSignal.timeout(timeoutMs);
  const built = await buildGuestImage({
    manifest: image,
    out,
    workDir: join(workDir, "img"),
    cc: imageCc ?? "cc",
    timeoutMs,
    signal:
      signal === undefined ? deadline : AbortSignal.any([signal, deadline]),
  });
  if (deadline.aborted && !signal?.aborted)
    return err(
      `image failed: the image build passed its ${timeoutMs} ms time limit`,
    );
  return built.ok ? ok(undefined) : err(built.text);
};
