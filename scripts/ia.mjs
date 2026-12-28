#!/usr/bin/env node

import { delimiter } from "node:path";
import { existsSync } from "node:fs";
import { access } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const entrypoint = new URL("../dist/main.js", import.meta.url);
const built = await access(entrypoint).then(
  () => true,
  (cause) => {
    if (cause?.code !== "ENOENT") throw cause;
    return false;
  },
);

// Hand off the process so each runtime owns stdio, signals and exit status.
async function dispatch(launcher, commandLength) {
  process.argv.splice(1, commandLength + 1, fileURLToPath(launcher));
  await import(launcher.href);
}

if (built && process.argv[2] === "sculta") {
  const mcp = process.argv[3] === "mcp";
  const launcher = new URL(
    mcp ? "../bin/sculta-mcp.mjs" : "../bin/sculta.mjs",
    import.meta.resolve("sculta-3d"),
  );
  await dispatch(launcher, mcp ? 2 : 1);
} else if (built && process.argv[2] === "research") {
  const { researchLauncher } =
    await import("../dist/invention/ResearchRuntime.js");
  const launcher = researchLauncher();
  if (launcher && existsSync(launcher)) {
    await dispatch(launcher, 1);
  } else {
    process.stderr.write("IA's research launcher is missing. Reinstall IA.\n");
    process.exitCode = 1;
  }
} else if (built) {
  // Managed installs keep REA alongside IA, even in hosts with a minimal PATH.
  if (existsSync(new URL("../../.ia-release", import.meta.url))) {
    const bin = fileURLToPath(new URL("../../bin", import.meta.url));
    process.env.PATH = [bin, process.env.PATH].filter(Boolean).join(delimiter);
  }
  const { runEntrypoint } = await import(entrypoint.href);
  await runEntrypoint();
} else {
  const packageRoot = fileURLToPath(new URL("../", import.meta.url));
  process.stderr.write(
    `IA's compiled runtime is missing. Run npm ci and npm run build in ${packageRoot}, or reinstall ia-agents.\n`,
  );
  process.exitCode = 1;
}
