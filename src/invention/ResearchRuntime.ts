import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const packageRoot = new URL("../../", import.meta.url);

/** A damaged bundle must never silently select a different executable on PATH. */
export function researchLauncher(root = packageRoot): URL | undefined {
  const bundled = new URL("research/scripts/rea.mjs", root);
  if (existsSync(bundled) || existsSync(new URL("research/package.json", root)))
    return bundled;
  if (existsSync(new URL("../.ia-release", root)))
    return new URL("../rea/scripts/rea.mjs", root);
  return undefined;
}

export function researchServer(
  requested?: readonly string[],
  root = packageRoot,
) {
  if (requested) {
    const [command, ...args] = requested;
    if (!command) throw new Error("Missing REA command.");
    return { command, args };
  }
  const launcher = researchLauncher(root);
  return launcher
    ? { command: process.execPath, args: [fileURLToPath(launcher), "mcp"] }
    : { command: "rea", args: ["mcp"] };
}
