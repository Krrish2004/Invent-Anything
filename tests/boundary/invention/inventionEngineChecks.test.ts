import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { AnalysisInputError } from "../../../src/domain/analysisErrorCore.js";
import { createInventionService } from "../../../src/composition/invention.js";
import { replayInventionEvents } from "../../../src/domain/invention/inventionEvents.js";
import { readInventionEvents } from "../../../src/invention/InventionEventLog.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const sources = [{ basis: "observed" as const, reference: "checks test" }];
const service = createInventionService();

const must = <T>(result: { ok: boolean; value?: T }): T => {
  expect(result.ok).toBe(true);
  return result.value!;
};
const leaf = (depends_on: string[]) => ({
  kind: "buildable" as const,
  interface: "default export",
  approach: "return a constant",
  test_plan: "import and check",
  estimated_loc: 3,
  depends_on,
});

/** Start an invention whose root is split into leaves 1.1 and 1.2, each with knowledge. */
const setup = async (): Promise<string> => {
  const workspace = await createTestTempDirectory("rea-invention-checks-");
  const know = async (node_id: string) =>
    must(
      await service.recordKnowledge({
        workspace,
        node_id,
        what_it_is: "a part",
        what_it_does: "works",
        sources,
      }),
    );
  must(await service.start({ workspace, name: "Checks", goal: "two parts" }));
  await know("1");
  must(
    await service.decide({
      workspace,
      node_id: "1",
      decision: {
        kind: "split",
        glue: "import both",
        children: [
          { title: "Left", goal: "left part" },
          { title: "Right", goal: "right part" },
        ],
      },
    }),
  );
  await know("1.1");
  await know("1.2");
  return workspace;
};

const decide = async (workspace: string, node_id: string, deps: string[]) =>
  must(await service.decide({ workspace, node_id, decision: leaf(deps) }));

const submit = (
  workspace: string,
  node_id: string,
  script: string,
  options: { files: string[]; require_red?: boolean },
) =>
  service.submitBuild({
    workspace,
    node_id,
    files: options.files,
    require_red: options.require_red === true,
    test_command: [process.execPath, script],
  });

const ruleOf = (result: { ok: boolean; error?: unknown }): unknown => {
  expect(result.ok).toBe(false);
  expect(result.error).toBeInstanceOf(AnalysisInputError);
  const issue = (result.error as AnalysisInputError).issues[0];
  return (issue?.observed as { rule?: string } | undefined)?.rule;
};

const writeLeft = async (workspace: string, importsImpl: boolean) => {
  await writeFile(join(workspace, "left.mjs"), 'export default "left";\n');
  await writeFile(
    join(workspace, "left.test.mjs"),
    importsImpl
      ? 'import v from "./left.mjs";\nif (v !== "left") process.exit(1);\n'
      : "process.exit(0);\n",
  );
};

it("refuses require_red when the test passes without the implementation", async () => {
  const workspace = await setup();
  await decide(workspace, "1.1", []);
  await decide(workspace, "1.2", []);
  await writeLeft(workspace, false);
  const refused = await submit(workspace, "1.1", "left.test.mjs", {
    files: ["left.mjs"],
    require_red: true,
  });
  expect(ruleOf(refused)).toBe("tests_not_red");
  expect(await readFile(join(workspace, "left.mjs"), "utf8")).toBe(
    'export default "left";\n',
  );
});

it("accepts require_red when the test imports the implementation", async () => {
  const workspace = await setup();
  await decide(workspace, "1.1", []);
  await decide(workspace, "1.2", []);
  await writeLeft(workspace, true);
  const built = must(
    await submit(workspace, "1.1", "left.test.mjs", {
      files: ["left.mjs"],
      require_red: true,
    }),
  );
  expect(built.build?.passed).toBe(true);
  expect(await readFile(join(workspace, "left.mjs"), "utf8")).toBe(
    'export default "left";\n',
  );
});

it("refuses an undeclared dependency and accepts it once declared", async () => {
  const workspace = await setup();
  await decide(workspace, "1.1", []);
  await decide(workspace, "1.2", []);
  await writeLeft(workspace, true);
  must(
    await submit(workspace, "1.1", "left.test.mjs", { files: ["left.mjs"] }),
  );
  await writeFile(
    join(workspace, "right.mjs"),
    'import l from "./left.mjs";\nexport default l === "left" ? "right" : "";\n',
  );
  await writeFile(
    join(workspace, "right.test.mjs"),
    'import v from "./right.mjs";\nif (v !== "right") process.exit(1);\n',
  );
  const refused = await submit(workspace, "1.2", "right.test.mjs", {
    files: ["right.mjs"],
  });
  expect(ruleOf(refused)).toBe("undeclared_dependency");

  must(
    await service.decide({
      workspace,
      node_id: "1.2",
      decision: { kind: "reopen" },
    }),
  );
  await decide(workspace, "1.2", ["1.1"]);
  const built = must(
    await submit(workspace, "1.2", "right.test.mjs", { files: ["right.mjs"] }),
  );
  expect(built.build?.passed).toBe(true);
});

it("replays the event log into the on-disk ledger", async () => {
  const workspace = await setup();
  await decide(workspace, "1.1", []);
  await decide(workspace, "1.2", []);
  await writeLeft(workspace, true);
  must(
    await submit(workspace, "1.1", "left.test.mjs", { files: ["left.mjs"] }),
  );
  const events = await readInventionEvents(workspace, "test");
  expect(events.ok).toBe(true);
  const replayed = replayInventionEvents(events.ok ? events.value : []);
  expect(replayed.ok).toBe(true);
  const onDisk = JSON.parse(
    await readFile(join(workspace, ".ia", "invention.json"), "utf8"),
  );
  expect(replayed.ok ? replayed.value : undefined).toEqual(onDisk);
});

it("restores an interrupted red check on the next ledger read", async () => {
  const workspace = await setup();
  const original = 'export default "left";\n';
  await writeFile(join(workspace, "left.mjs"), "");
  const backupDir = join(workspace, ".ia", "red", "run-1");
  await mkdir(backupDir, { recursive: true });
  await writeFile(join(backupDir, "0"), original);
  await writeFile(
    join(workspace, ".ia", "red-pending.json"),
    JSON.stringify([{ file: "left.mjs", backup: ".ia/red/run-1/0" }]),
  );
  must(await service.inspect({ workspace }));
  expect(await readFile(join(workspace, "left.mjs"), "utf8")).toBe(original);
});
