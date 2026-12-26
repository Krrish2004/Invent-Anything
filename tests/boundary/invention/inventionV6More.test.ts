import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  aSource,
  build,
  builtPair,
  must,
  ruleOf,
  service,
  write,
} from "../../fixtures/inventionHarness.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const git = (cwd: string, ...args: string[]) =>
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
    { cwd, stdio: "pipe" },
  );

it("impact lists changed files, owners, ancestors and dependents (Z5)", async () => {
  const workspace = await builtPair("Impact");
  git(workspace, "init", "-q");
  git(workspace, "add", ".");
  git(workspace, "commit", "-q", "-m", "base");
  const clean = must(
    await service.inspect({ workspace, view: "impact", since: "HEAD" }),
  );
  expect(clean.impact?.files).toEqual([]);
  await write(workspace, "a.mjs", `${aSource}// edited\n`);
  const result = must(
    await service.inspect({ workspace, view: "impact", since: "HEAD" }),
  );
  expect(result.impact?.files).toEqual(["a.mjs"]);
  expect(result.impact?.changed).toEqual(["1.1"]);
  expect(result.impact?.rebuild).toEqual(["1"]);
  expect(result.impact?.rebuild_if_interface_changes).toEqual(["1.2"]);
  const refused = await service.inspect({
    workspace,
    view: "impact",
    since: "--evil",
  });
  expect(refused.ok).toBe(false);
});

it("html is a self-contained page with every node id and no script (Z7)", async () => {
  const workspace = await builtPair("Html Page");
  const result = must(await service.inspect({ workspace, view: "html" }));
  const html = result.html ?? "";
  expect(html.startsWith("<!doctype html>")).toBe(true);
  expect(html).toContain("Html Page");
  for (const id of ["1", "1.1", "1.2"]) expect(html).toContain(id);
  expect(html).not.toContain("<script");
});

describe("mounting a finished node of another invention (Z8)", () => {
  const mounted = async () => {
    const a = await builtPair("Source");
    const digest = must(
      await service.inspect({ workspace: a, view: "digest", node_id: "1.1" }),
    ).subtree_digest;
    expect(digest).toMatch(/^[0-9a-f]{64}$/u);
    const b = await createTestTempDirectory("rea-invention-v6-b-");
    must(await service.start({ workspace: b, name: "Consumer", goal: "uses" }));
    must(
      await service.recordKnowledge({
        workspace: b,
        node_id: "1",
        what_it_is: "a part",
        what_it_does: "works",
        sources: [{ basis: "observed", reference: "v6 test" }],
      }),
    );
    must(
      await service.decide({
        workspace: b,
        node_id: "1",
        decision: {
          kind: "buildable",
          interface: "default export",
          approach: "reuse the mounted module",
          test_plan: "run it",
          estimated_loc: 2,
          depends_on: [],
          files: ["use.mjs"],
          mounts: { workspace: a, node_id: "1.1", digest: digest as string },
        },
      }),
    );
    await write(b, "use.mjs", "export default 1;\n");
    await write(b, "ok.test.mjs", "process.exit(0);\n");
    return { a, b };
  };

  it("accepts a pinned mount and records mounted_from", async () => {
    const { a, b } = await mounted();
    const built = must(await build(b, "1", ["use.mjs"], "ok.test.mjs"));
    expect(built.build?.passed).toBe(true);
    expect(built.build?.mounted_from).toEqual({
      workspace: a,
      node_id: "1.1",
    });
    const ledger = JSON.parse(
      await readFile(join(b, ".ia", "invention.json"), "utf8"),
    );
    expect(ledger.nodes["1"].build.mounted_from.node_id).toBe("1.1");
  });

  it("refuses a rebuild once the mounted files drift on disk", async () => {
    const { a, b } = await mounted();
    must(await build(b, "1", ["use.mjs"], "ok.test.mjs"));
    await write(a, "a.mjs", `${aSource}// drifted\n`);
    const again = await build(b, "1", ["use.mjs"], "ok.test.mjs");
    expect(again.ok).toBe(false);
    expect(ruleOf(again)).toBe("mount_drift");
    expect(JSON.stringify((again as { error: unknown }).error)).toMatch(
      /changed on disk|digest|subtree/u,
    );
  });
});
