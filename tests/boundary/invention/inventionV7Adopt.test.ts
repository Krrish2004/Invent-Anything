import { describe, expect, it } from "vitest";

import {
  lockfile,
  must,
  put,
  readLedger,
  service,
} from "../../fixtures/inventionV7Harness.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const padWorkspace = async () => {
  const workspace = await createTestTempDirectory("rea-invention-v7-");
  await put(
    workspace,
    "package.json",
    JSON.stringify({
      name: "w",
      type: "module",
      dependencies: { "left-pad": "1.3.0", "is-odd": "3.0.1" },
    }),
  );
  await put(
    workspace,
    "package-lock.json",
    lockfile({ "left-pad": "1.3.0", "is-odd": "3.0.1" }),
  );
  // Stub installs so the test can import src/pad.js; the pin reads only the lockfile.
  for (const name of ["left-pad", "is-odd"]) {
    await put(
      workspace,
      `node_modules/${name}/package.json`,
      JSON.stringify({
        name,
        version: "1.0.0",
        type: "module",
        main: "index.js",
      }),
    );
    await put(
      workspace,
      `node_modules/${name}/index.js`,
      "export default (x) => x;\n",
    );
  }
  await put(
    workspace,
    "src/pad.js",
    'import leftPad from "left-pad";\nimport isOdd from "is-odd";\nexport const padWith = (s) => leftPad(s, 4);\nexport const odd = (n) => isOdd(n);\nexport const width = (s) => s.length;\n',
  );
  await put(
    workspace,
    "src/pad.test.js",
    [
      'import { test } from "node:test";',
      'import assert from "node:assert/strict";',
      'import { width } from "./pad.js";',
      'test("width", () => assert.equal(width("ab"), 2));',
      "",
    ].join("\n"),
  );
  await put(
    workspace,
    ".ia/config.json",
    JSON.stringify({ test_runner: { command: [process.execPath, "--test"] } }),
  );
  return workspace;
};

describe("adopt from nothing with an external import", () => {
  it("previews with no refusals and an Existing software node", async () => {
    const workspace = await padWorkspace();
    const preview = must(
      await service.adopt({ workspace, files: ["src/pad.js"], apply: false }),
    );
    expect(preview.would_refuse).toEqual([]);
    expect((preview.proposal ?? []).map((n) => n.title)).toContain(
      "Existing software",
    );
  });

  it("builds a pinned left-pad leaf its importer depends on, listed in the bom", async () => {
    const workspace = await padWorkspace();
    const adopted = must(
      await service.adopt({
        workspace,
        files: ["src/pad.js"],
        apply: true,
        build: true,
      }),
    );
    expect(adopted.phase).toBe("complete");
    const nodes = Object.values((await readLedger(workspace)).nodes) as any[];
    const pkgs = nodes.filter((n) => n.decision?.existing !== undefined);
    expect(pkgs.map((n) => n.decision.existing.source.name).sort()).toEqual([
      "is-odd",
      "left-pad",
    ]);
    for (const pkg of pkgs)
      expect(pkg.build.pin.digest).toMatch(/^[0-9a-f]{64}$/u);
    const importer = nodes.find((n) =>
      n.decision?.files?.includes("src/pad.js"),
    );
    for (const pkg of pkgs)
      expect(importer.decision.depends_on).toContain(pkg.node_id);

    const bom = must(await service.inspect({ workspace, view: "bom" }));
    expect(bom.bill_of_materials).toHaveLength(2);
    const padEntry = bom.bill_of_materials?.find(
      (e) => e.source.kind === "package" && e.source.name === "left-pad",
    );
    expect(padEntry).toMatchObject({
      pinned: true,
      dependents: [importer.node_id],
      source: { version: "1.3.0" },
    });
  });
});

describe("prior art", () => {
  it("lists a declared dependency for a node that names its job", async () => {
    const workspace = await padWorkspace();
    must(
      await service.start({
        workspace,
        name: "Pad strings left",
        goal: "pad strings on the left",
      }),
    );
    const result = must(
      await service.gather({
        workspace,
        node_id: "1",
        prior_art: true,
      }),
    );
    expect(result.prior_art).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: expect.objectContaining({ name: "left-pad" }),
        }),
      ]),
    );
  });
});
