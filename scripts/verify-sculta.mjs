import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const launcher = fileURLToPath(new URL("./ia.mjs", import.meta.url));
const model = "block = box(2,3,4)";
const volumeLimit = 'assert volume(block) < 5, "volume limit"';

function verifyCli(cwd) {
  function run(args, input, expectedStatus = 0) {
    const result = spawnSync(process.execPath, [launcher, "sculta", ...args], {
      cwd,
      input,
      encoding: "utf8",
      timeout: 15_000,
    });
    if (result.error) throw result.error;
    assert.equal(result.status, expectedStatus, result.stderr || result.stdout);
    return result.stdout.trim();
  }

  const box = JSON.parse(
    run(["eval", "--json", "--strict", "--critique", "--raw-box", "-"], model),
  );
  assert.equal(box.ok, true);
  assert.equal(box.parts.block.volume, 2 * 3 * 4);
  assert.equal(box.parts.block.surface_area, 2 * (2 * 3 + 3 * 4 + 2 * 4));
  assert.equal(box.parts.block.watertight, true);
  assert.match(box.lint.critique, /RAW_BOX/);
  const lint = JSON.parse(run(["lint", "--json", "--raw-box", "-"], model));
  assert.deepEqual(lint.findings, box.lint.findings);
  assert.ok(
    lint.findings.some(
      ({ code, part }) => code === "RAW_BOX" && part === "block",
    ),
  );
  const rejected = JSON.parse(
    run(["eval", "--json", "--strict", "-"], model + "\n" + volumeLimit, 3),
  );
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /invariant violation.*volume limit/);
  return run(["--version"]);
}

async function verifyMcp(cwd) {
  const client = new Client({ name: "ia-sculta-check", version: "1" });
  const journal = join(cwd, "session.jsonl");
  const expected = [];
  async function call(tool, args, rev, ok = true) {
    const result = await client.callTool({ name: tool, arguments: args });
    const text = result.content
      .filter((item) => item.type === "text")
      .map((item) => item.text)
      .join("\n");
    assert.equal(!result.isError, ok, text);
    expected.push({ tool, args, rev, ok, text });
    return text;
  }
  async function inspect(volume, rev) {
    const text = await call("inspect", {}, rev);
    assert.match(text, /parts=1\b/);
    const block = /- block: .*WT=ok NM=0 B=0 .*vol=([\d.]+)/.exec(text);
    assert.ok(block, text);
    assert.equal(Number(block[1]), volume);
  }
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [launcher, "sculta", "mcp", "--root", cwd, "--log", journal],
        cwd,
      }),
    );
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(({ name }) => name).sort(), [
      "eval",
      "export",
      "inspect",
      "tx",
    ]);
    const { prompts } = await client.listPrompts();
    const { resources } = await client.listResources();
    assert.ok(prompts.length > 0);
    assert.ok(resources.some(({ uri }) => uri === "sculta://spec"));
    const spec = await client.readResource({ uri: "sculta://spec" });
    assert.match(spec.contents[0].text, /box/);
    console.log(
      JSON.stringify({
        tools: tools.length,
        prompts: prompts.length,
        resources: resources.length,
      }),
    );
    await call("eval", { code: model, strict: true }, 1);
    await inspect(24, 1);
    assert.match(
      await call("inspect", { lint: true }, 1),
      /OK lint: 0 findings/,
    );
    await call("tx", { action: "checkpoint", tag: "original" }, 1);
    const edit = await call(
      "eval",
      { code: "block = block | scale(2,1,1)" },
      2,
    );
    assert.match(edit, /diff: block: vol \+24\.000 -> 48\.000/);
    const error = await call(
      "eval",
      {
        code: "block = block | scale(3,1,1)\n" + volumeLimit,
        strict: true,
      },
      2,
      false,
    );
    assert.match(error, /volume limit.*144\.000.*auto-rolled back/);
    await inspect(48, 2);
    await call("eval", { code: "block = block | scale(4,1,1)" }, 3);
    await inspect(192, 3);
    await call("tx", { action: "undo" }, 4);
    await inspect(48, 4);
    await call("tx", { action: "rollback", tag: "original" }, 5);
    await inspect(24, 5);
  } finally {
    await client.close();
  }

  const entries = (await readFile(journal, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(entries.length, expected.length);
  for (const [index, { rec, tool, args, rev, ok, text }] of entries.entries()) {
    assert.equal(rec, "r" + (index + 1));
    assert.deepEqual({ tool, args, rev, ok, text }, expected[index]);
  }
  return entries.length;
}

const cwd = await mkdtemp(join(tmpdir(), "ia-sculta-"));
try {
  const version = verifyCli(cwd);
  const manifest = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  assert.equal(version, "sculta " + manifest.dependencies["sculta-3d"]);
  const records = await verifyMcp(cwd);
  console.log(
    JSON.stringify({ version, volume: 24, journal_records: records, ok: true }),
  );
} finally {
  await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
}
