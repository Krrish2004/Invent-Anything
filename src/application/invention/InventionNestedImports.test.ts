import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { nestedProgress } from "../../domain/invention/inventionNestedDigest.js";
import { err, ok } from "../../domain/result.js";
import {
  ON_DISK,
  PARENT,
  childOf,
  nestedLeaf,
  nestedWorkspaces,
  parentLedger,
} from "../../../tests/fixtures/invention/nestedWorkspaces.js";
import { childLedger } from "../../../tests/fixtures/invention/nestedWorkspacesRuns.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import type { InventionLinkedLedgerPorts } from "./InventionLinkedLedgerPorts.js";
import {
  importsForBrief,
  syncImports,
  type InventionImportPorts,
} from "./InventionNestedImports.js";

const MM = childOf("mm");
const FS = childOf("fs");
const PLAN = "plan_invention";

type Port = NonNullable<InventionImportPorts["materializeImports"]>;
// The import port joins the probe type with a request of v22-imports; until then it is added
// through this type, so the file type-checks in both states.
type Ports = Partial<InventionBuildProbe & InventionLinkedLedgerPorts> &
  InventionImportPorts;

/** The parent of the fixtures: 1.1 is the nested `mm`, 1.2 the nested `fs`, which depends on the given nodes. */
const parentWith = (dependsOn: string[]): InventionLedger => {
  const fs = nestedLeaf("fs");
  const decision = { ...fs.decision, depends_on: dependsOn };
  return parentLedger(nestedLeaf("mm"), { decision });
};

/** The two workspaces with an import port that records its calls; `over` adds or replaces probe members. */
const setup = (over: Ports = {}) => {
  const materializeImports = vi.fn<Port>(async (_workspace, sets) =>
    ok(sets.map((set) => `imports/${set.name}/x`)),
  );
  const ports: Ports = { materializeImports, ...over };
  return { ...nestedWorkspaces({ probe: ports }), materializeImports };
};

/** Sync the imports of `fs`, the leaf 1.2 of the parent. */
const sync = (env: ReturnType<typeof setup>, dependsOn: string[]) =>
  syncImports(env.context, {
    workspace: PARENT,
    ledger: parentWith(dependsOn),
    leaf: { node_id: "1.2", path: "fs" },
  });

describe("syncImports", () => {
  it("calls no port and makes no folder for a leaf with no nested leaf upstream", async () => {
    const env = setup();
    env.ledgers.set(MM, childLedger(ON_DISK));
    expect(await sync(env, [])).toEqual(ok({ imports: [], written: [] }));
    expect(env.materializeImports).not.toHaveBeenCalled();
    expect(env.folders.size).toBe(0);
    expect(env.reads).toEqual([]);
  });

  it("hands the port the folder of the leaf and the absolute folder of each provider", async () => {
    const env = setup();
    env.ledgers.set(MM, childLedger(ON_DISK));
    expect(await sync(env, ["1.1"])).toEqual(
      ok({ imports: ["mm"], written: ["imports/mm/x"] }),
    );
    expect(env.materializeImports).toHaveBeenCalledTimes(1);
    expect(env.materializeImports).toHaveBeenCalledWith(
      FS,
      [{ name: "mm", from: MM, files: ["src/pfa.c"] }],
      "invent",
    );
    // The folder of the leaf is made; the provider's folder is only looked at.
    expect([...env.folders]).toEqual([FS]);
    expect(env.reads).toEqual([]);
    expect(env.writes).toEqual([]);
  });

  it("gives the reason when a provider has no ledger or is not complete", async () => {
    const env = setup();
    expect(await sync(env, ["1.1"])).toEqual(err("mm has no ledger yet"));
    const open = childLedger();
    env.ledgers.set(MM, open);
    expect(await sync(env, ["1.1"])).toEqual(
      err(`mm is not complete: ${nestedProgress(open)}`),
    );
    expect(env.materializeImports).not.toHaveBeenCalled();
    expect(env.folders.size).toBe(0);
  });

  it("says so when the server has no port that writes imports", async () => {
    const env = nestedWorkspaces();
    env.ledgers.set(MM, childLedger(ON_DISK));
    const synced = await syncImports(env.context, {
      workspace: PARENT,
      ledger: parentWith(["1.1"]),
      leaf: { node_id: "1.2", path: "fs" },
    });
    expect(synced).toEqual(err("this IA server cannot write imports"));
    expect(env.folders.size).toBe(0);
  });

  it("passes the refusal of the port on as one line", async () => {
    const userMessage =
      "imports/mm is a symbolic link;\n  nothing was written.";
    const refusing: Port = async () =>
      err(new AnalysisInputError("invent", { userMessage }));
    const env = setup({ materializeImports: refusing });
    env.ledgers.set(MM, childLedger(ON_DISK));
    expect(await sync(env, ["1.1"])).toEqual(
      err("imports/mm is a symbolic link; nothing was written."),
    );
  });

  it("passes on the refusal of a folder that cannot be made", async () => {
    const refused = new AnalysisInputError("invent", { userMessage: "no" });
    // A provider's folder is looked up; the folder of the leaf is made, and that is refused.
    const env = setup({
      nestedWorkspace: async (workspace, path, _operation, create) =>
        create === true ? err(refused) : ok(`${workspace}/${path}`),
    });
    env.ledgers.set(MM, childLedger(ON_DISK));
    expect(await sync(env, ["1.1"])).toEqual(err("no"));
    expect(env.materializeImports).not.toHaveBeenCalled();
  });
});

describe("importsForBrief", () => {
  const listing = (paths: readonly string[]) => vi.fn(async () => ok(paths));
  /** A source reader that gives every file `perFile` signatures that name it. */
  const describing = (perFile = 1) =>
    vi.fn(async (_workspace: string, paths: readonly string[]) =>
      ok(
        paths.map((path) => ({
          path,
          doc: null,
          exports: Array.from({ length: perFile }, (_, at) => ({
            signature: `int f${at}(void); /* ${path} */`,
            doc: null,
          })),
          imports: [],
        })),
      ),
    );
  const briefOf = (probe: Partial<InventionBuildProbe>) =>
    importsForBrief(nestedWorkspaces({ probe }).context, PARENT, PLAN);

  it("is empty when the probe cannot list files or the listing fails", async () => {
    const failing = async () => err(new AnalysisInputError(PLAN));
    expect(await briefOf({})).toEqual([]);
    expect(await briefOf({ listFiles: failing })).toEqual([]);
  });

  it("groups the files under imports/ by name and leaves the marker out", async () => {
    const listFiles = listing([
      "src/fs.c",
      "imports/types/src/types.h",
      "imports/mm/src/pfa.h",
      "imports/mm/Makefile",
      "./imports/mm/src/pfa.c",
      "imports/readme.md",
      "imports/virtio-gpu/src/a.h",
      "docs/imports/mm/a.h",
    ]);
    const describeSource = describing();
    expect(await briefOf({ listFiles, describeSource })).toEqual([
      {
        name: "mm",
        files: ["imports/mm/src/pfa.c", "imports/mm/src/pfa.h"],
        signatures: ["int f0(void); /* imports/mm/src/pfa.h */"],
      },
      {
        name: "types",
        files: ["imports/types/src/types.h"],
        signatures: ["int f0(void); /* imports/types/src/types.h */"],
      },
    ]);
    expect(listFiles).toHaveBeenCalledWith(PARENT, PLAN);
    expect(describeSource).toHaveBeenCalledTimes(2);
    expect(describeSource).toHaveBeenCalledWith(
      PARENT,
      ["imports/mm/src/pfa.h"],
      PLAN,
    );
  });

  it("reads at most 24 headers and shows at most 40 signatures of an import", async () => {
    const headers = Array.from(
      { length: 30 },
      (_, at) => `imports/big/src/h${String(at).padStart(2, "0")}.h`,
    );
    const listFiles = listing(headers);
    const describeSource = describing(2);
    const briefs = await briefOf({ listFiles, describeSource });
    expect(briefs.map((brief) => brief.name)).toEqual(["big"]);
    expect(briefs[0]?.files).toEqual(headers);
    expect(briefs[0]?.signatures).toHaveLength(40);
    expect(describeSource.mock.calls[0]?.[1]).toEqual(headers.slice(0, 24));
  });

  it("lists the files without signatures when the source cannot be read", async () => {
    const listFiles = listing(["imports/mm/src/pfa.h", "imports/js/a.mjs"]);
    const failing = vi.fn(async () => err(new AnalysisInputError(PLAN)));
    const expected = [
      { name: "js", files: ["imports/js/a.mjs"] },
      { name: "mm", files: ["imports/mm/src/pfa.h"] },
    ];
    const plain = await briefOf({ listFiles });
    expect(plain).toEqual(expected);
    expect(plain[1]).not.toHaveProperty("signatures");
    const unread = await briefOf({ listFiles, describeSource: failing });
    expect(unread).toEqual(expected);
    expect(unread[1]).not.toHaveProperty("signatures");
    // An import with no header is not read at all.
    expect(failing).toHaveBeenCalledTimes(1);
  });

  it("shows the first sixteen imports", async () => {
    const paths = Array.from(
      { length: 20 },
      (_, at) => `imports/p${String(at).padStart(2, "0")}/src/a.c`,
    );
    const briefs = await briefOf({ listFiles: listing(paths) });
    expect(briefs).toHaveLength(16);
    expect(briefs.at(-1)?.name).toBe("p15");
  });
});
