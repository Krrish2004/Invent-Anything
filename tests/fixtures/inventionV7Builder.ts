import { know, leaf, must, put, service, split } from "./inventionV7Harness.js";

/** A fake builder: reads the brief (last argument), finds the node title and writes its module and a node:test test. */
export const fakeBuilderSource = `import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const brief = readFileSync(process.argv.at(-1), "utf8");
const title = /^# Node [\\d.]+: (.+)$/mu.exec(brief)?.[1]?.trim();
if (title === undefined) { console.error("no title in brief"); process.exit(2); }
const stem = "src/" + title.toLowerCase();
const retry = brief.includes("Attempt 1 failed");
const failFirst = title === "Flaky" && !retry;
mkdirSync("src", { recursive: true });
writeFileSync(stem + ".mjs", "export const name = " + JSON.stringify(title) + ";\\n");
writeFileSync(stem + ".test.mjs", [
  'import { test } from "node:test";',
  'import assert from "node:assert/strict";',
  'import { name } from "./' + title.toLowerCase() + '.mjs";',
  'test("name", () => assert.equal(name, ' + (failFirst ? '"wrong"' : JSON.stringify(title)) + "));",
  "",
].join("\\n"));
`;

/** A started two-leaf invention: root split, leaves with planned files `src/<title>.mjs`. */
export const plannedPair = async (
  workspace: string,
  titles: [string, string],
) => {
  must(await service.start({ workspace, name: "Dispatch", goal: "two parts" }));
  await split(workspace, "1", titles);
  for (const [index, title] of titles.entries()) {
    const id = `1.${index + 1}`;
    await know(workspace, id);
    must(
      await service.decide({
        workspace,
        node_id: id,
        decision: leaf([], { files: [`src/${title.toLowerCase()}.mjs`] }),
      }),
    );
  }
  must(
    await service.decide({
      workspace,
      node_id: "1",
      decision: { kind: "integration", integration: "none" },
    }),
  );
  await put(workspace, "tools/fake-builder.mjs", fakeBuilderSource);
};
