import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";
import { expect, it } from "vitest";

import {
  buildWith,
  must,
  ruleOf,
  service,
  twoLeaves,
  write,
} from "../../fixtures/inventionHarness.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const impl = `export function isAdult(age, member) {
  if (age >= 18 && member) {
    return true;
  }
  return false;
}
`;
const weak = `import * as m from "./adult.mjs";
if (typeof m.isAdult !== "function") process.exit(1);
`;

/** Survivors parsed from survey briefs: "- `file:line` changes `operator` in ...". */
// Brief lines read `file:line` (before v12) or `file:line:column` (v12 names the exact site).
const survivorsOf = (briefs: readonly string[]) =>
  briefs.flatMap((brief) =>
    [
      ...brief.matchAll(/^- `([^`:]+):(\d+)(?::(\d+))?` changes `([^`]+)`/gmu),
    ].map((match) => ({
      file: match[1]!,
      line: Number(match[2]),
      ...(match[3] !== undefined && { column: Number(match[3]) }),
      operator: match[4]!,
      reason: "equivalent for this test",
    })),
  );

it("accepts a weak test once every surviving mutant is ignored and records the count", async () => {
  const workspace = await twoLeaves("Ignore", ["Adult", "Other"]);
  await write(workspace, "adult.mjs", impl);
  await write(workspace, "adult.test.mjs", weak);
  const mutation = { min_score: 0.6, max_mutants: 6 };
  const options = { files: ["adult.mjs"], script: "adult.test.mjs" };
  expect(
    ruleOf(
      await buildWith(workspace, "1.1", {
        ...options,
        require_mutation: mutation,
      }),
    ),
  ).toBe("tests_weak");

  must(await buildWith(workspace, "1.1", options));
  const surveyed = must(await service.survey({ workspace, node_ids: ["1.1"] }));
  expect(surveyed.briefs ?? []).not.toEqual([]);
  const ignore = survivorsOf(surveyed.briefs!);
  expect(ignore.length).toBeGreaterThanOrEqual(1);

  const built = must(
    await buildWith(workspace, "1.1", {
      ...options,
      require_mutation: { ...mutation, ignore },
    }),
  );
  expect(built.build?.passed).toBe(true);
  expect(built.build?.mutation?.ignored).toBe(ignore.length);
  const ledger = JSON.parse(
    await readFile(join(workspace, ".ia", "invention.json"), "utf8"),
  );
  expect(ledger.nodes["1.1"].build.mutation.ignored).toBe(ignore.length);
  expect(await readFile(join(workspace, "adult.mjs"), "utf8")).toBe(impl);
});

it("gathers deeper from a real archive and reports the probes that ran", async () => {
  const workspace = await createTestTempDirectory("rea-invention-v5-gather-");
  const target = join(workspace, "sample.zip");
  const writer = new ZipWriter(new Uint8ArrayWriter());
  await writer.add("hello.txt", new TextReader("hello from the archive"));
  await writer.add("lib/data.json", new TextReader('{"answer":42}'));
  await writeFile(target, await writer.close());
  must(await service.start({ workspace, name: "Deep", goal: "learn zip" }));

  const shallow = must(
    await service.gather({ workspace, node_id: "1", target, depth: 0 }),
  );
  const deep = must(
    await service.gather({ workspace, node_id: "1", target, depth: 1 }),
  );
  expect(deep.gathered!.records).toBeGreaterThanOrEqual(1);
  expect(deep.gathered!.records).toBeGreaterThanOrEqual(
    shallow.gathered!.records,
  );
  expect(deep.gathered!.gaps.every((gap) => typeof gap === "string")).toBe(
    true,
  );
});
