// Bootstrap from a fresh checkout. Keep this file ASCII for Windows PowerShell.
(async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { pathToFileURL } = await import("node:url");
  const temp = mkdtempSync(join(tmpdir(), "ia-source-"));
  const run = (...args) =>
    execFileSync("git", args, {
      cwd: temp,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    }).trim();
  try {
    console.log("Fetching Invent Anything from GitHub...");
    run(
      "clone",
      "--config=core.autocrlf=false",
      "--depth=1",
      "--branch=main",
      "--quiet",
      "https://github.com/Krrish2004/Invent-Anything.git",
      ".",
    );
    const revision = run("rev-parse", "HEAD");
    const { install } = await import(
      pathToFileURL(join(temp, "scripts", "install-source.mjs")).href
    );
    await install(process.argv.slice(2), revision);
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
})().catch((error) => {
  console.error(
    "IA setup failed:",
    error.code === "ENOENT" && error.path === "git"
      ? "Install Git and retry."
      : error.message,
  );
  process.exitCode = 1;
});
