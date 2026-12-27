// Use the portable toolchain only for this build. Never change system PATH.
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { execFileSync } from "node:child_process";
import { discoverCompiler } from "../build-source-windows.mjs";

const archiveURL =
  "https://github.com/brechtsanders/winlibs_mingw/releases/download/16.2.0posix-23.1.3-14.0.0-ucrt-r3/winlibs-x86_64-posix-seh-gcc-16.2.0-mingw-w64ucrt-14.0.0-r3.zip";
const expected =
  "3c69305081e4a647144339a936244fcf7d3d9e558319e1ad7be2cd2886d4b6a1";

async function unpack(temp) {
  const archive = join(temp, "winlibs.zip");
  const response = await fetch(archiveURL, {
    signal: AbortSignal.timeout(900000),
  });
  if (!response.ok || !response.body)
    throw new Error(
      "WinLibs download failed (HTTP " +
        response.status +
        "). Install x64 MinGW-w64 and retry.",
    );
  const digest = createHash("sha256");
  await pipeline(
    response.body,
    async function* (source) {
      for await (const block of source) {
        digest.update(block);
        yield block;
      }
    },
    createWriteStream(archive, { flags: "wx" }),
  );
  if (digest.digest("hex") !== expected)
    throw new Error("WinLibs SHA-256 mismatch. Refusing to extract.");
  execFileSync(
    join(process.env.SystemRoot, "System32", "tar.exe"),
    ["-xf", archive, "-C", temp],
    { stdio: "inherit" },
  );
  return join(temp, "mingw64", "bin");
}

export async function withCompiler(env, build) {
  if (await discoverCompiler()) return build(env);
  console.log(
    "Downloading temporary WinLibs x64 compiler (276 MB) and verifying SHA-256.",
  );
  const temp = await mkdtemp(join(tmpdir(), "ia-cc-"));
  try {
    const bin = await unpack(temp);
    const childEnv = { ...env };
    const key =
      Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
    childEnv[key] = bin + ";" + (env[key] ?? "");
    return await build(childEnv);
  } finally {
    await rm(temp, { force: true, recursive: true, maxRetries: 5 });
  }
}
