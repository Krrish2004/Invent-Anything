#!/usr/bin/env node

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

if (built) {
  const { runEntrypoint } = await import(entrypoint.href);
  await runEntrypoint();
} else {
  const packageRoot = fileURLToPath(new URL("../", import.meta.url));
  process.stderr.write(
    `IA's compiled runtime is missing. Run npm ci and npm run build in ${packageRoot}, or reinstall ia-agents.\n`,
  );
  process.exitCode = 1;
}
