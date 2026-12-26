import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { expect } from "vitest";

import {
  know,
  leaf,
  must,
  service,
  sources,
  split,
} from "./inventionHarness.js";

export { know, leaf, must, service, split };

/** Write a file, creating its folders. */
export const put = async (workspace: string, path: string, text: string) => {
  await mkdir(dirname(join(workspace, path)), { recursive: true });
  await writeFile(join(workspace, path), text);
};

/** A package-lock.json (lockfileVersion 3) listing the given npm packages. */
export const lockfile = (packages: Record<string, string>): string =>
  JSON.stringify({
    name: "w",
    version: "1.0.0",
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": { name: "w", version: "1.0.0" },
      ...Object.fromEntries(
        Object.entries(packages).map(([name, version]) => [
          `node_modules/${name}`,
          {
            version,
            resolved: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`,
            integrity: `sha512-${Buffer.from(name + version).toString("base64")}`,
          },
        ]),
      ),
    },
  });

/** The parsed .ia/invention.json ledger. */
export const readLedger = async (workspace: string) =>
  JSON.parse(await readFile(join(workspace, ".ia", "invention.json"), "utf8"));

/** Run git in a folder with a fixed identity. */
export const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.com",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, stdio: "pipe", encoding: "utf8" },
  ).trim();

/** The decision of an existing-software leaf. */
export const existingLeaf = (source: Record<string, unknown>) => ({
  ...leaf([], { estimated_loc: 1 }),
  existing: { source },
});

/** Start an invention whose root is a single existing-software leaf, with knowledge recorded. */
export const startExisting = async (
  workspace: string,
  source: Record<string, unknown>,
) => {
  must(await service.start({ workspace, name: "Reuse", goal: "reuse it" }));
  must(
    await service.recordKnowledge({
      workspace,
      node_id: "1",
      what_it_is: "existing software",
      what_it_does: "already does the job",
      sources,
    }),
  );
  return must(
    await service.decide({
      workspace,
      node_id: "1",
      decision: existingLeaf(source),
    }),
  );
};

/** The refusal rule of a rejected call, or its message. */
export const refusalRule = (result: { ok: boolean; error?: unknown }) => {
  expect(result.ok).toBe(false);
  const issue = (
    result.error as { issues?: { observed?: { rule?: string } }[] }
  ).issues?.[0];
  return issue?.observed?.rule;
};
