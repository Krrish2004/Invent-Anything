// Bound native TypeScript workers even on many-core development hosts.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
process.env.GOMAXPROCS ??= "3";
process.env.GOMEMLIMIT ??= "2800MiB";
const require = createRequire(import.meta.url);
await import(
  new URL(
    "./bin/tsc",
    pathToFileURL(require.resolve("typescript/package.json")),
  ).href
);
