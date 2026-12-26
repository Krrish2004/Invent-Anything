import { describe, expect, it } from "vitest";
import { repairInventionInputSchema } from "../../domain/invention/inventionRepairRequests.js";
import { ok } from "../../domain/result.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import {
  buildable,
  builderCalls,
  know,
  passRun,
  request,
  scope,
  setup,
} from "./InventionDispatchWorkflow.fixture.js";
import { dispatchInWorkspace } from "./InventionDispatchWorkflow.js";
import {
  hardenFake,
  hardenRequest,
} from "./InventionHardenWorkflow.fixture.js";
import { hardenInWorkspace } from "./InventionHardenWorkflow.js";
import {
  changeInWorkspace,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import { messageOf } from "./InventionRunStart.js";
import { repairNode } from "./InventionRepairLeaf.js";
import { repairInWorkspace } from "./InventionRepairWorkflow.js";

const leftOnly = { node_ids: ["1.1"] };
const leftBuild = {
  workspace: scope.workspace,
  node_id: "1.1",
  files: ["a.ts"],
  test_files: ["a.test.ts"],
  edited_files: [],
  require_red: false,
  test_command: ["vitest", "run", "a.test.ts"],
  timeout_ms: 1000,
};

const reopenRight = async (context: InventionServiceContext) => {
  const reopened = await changeInWorkspace(context, scope, {
    kind: "decide",
    node_id: "1.2",
    decision: { kind: "reopen" },
  });
  if (!reopened.ok) throw reopened.error;
};

const guidance = /inspect_invention with view "architecture".*1\.2/u;
const redesign = async (context: InventionServiceContext, nodeId: string) => {
  const command = know(nodeId);
  const changed = await changeInWorkspace(context, scope, {
    ...command,
    knowledge: {
      ...command.knowledge,
      how_it_works:
        "An updated mechanism supported by a different fixture source.",
      sources: [
        {
          basis: "derived",
          reference: "updated",
          evidence_id: `ev_${"b".repeat(64)}`,
        },
      ],
    },
  });
  if (!changed.ok) throw changed.error;
};

describe("architecture-first build admission", () => {
  it("previews the selected leaf but refuses to build it while an independent sibling is open", async () => {
    const { context, runTest, claims, briefs } = await setup({
      architectureFirst: true,
    });
    await reopenRight(context);

    const preview = await dispatchInWorkspace(
      context,
      request({ ...leftOnly, apply: false }),
    );
    if (!preview.ok) throw preview.error;
    expect(preview.value.dispatched?.[0]?.node_id).toBe("1.1");
    expect(preview.value.limitations).toEqual(
      expect.arrayContaining([expect.stringMatching(guidance)]),
    );

    const dispatch = await dispatchInWorkspace(context, request(leftOnly));
    const submit = await submitBuildInWorkspace(context, leftBuild);
    expect(!dispatch.ok && messageOf(dispatch.error)).toMatch(guidance);
    expect(!submit.ok && messageOf(submit.error)).toMatch(guidance);
    expect(runTest).not.toHaveBeenCalled();
    expect(claims()).toEqual([]);
    expect(briefs.size).toBe(0);

    const decided = await changeInWorkspace(
      context,
      scope,
      buildable("1.2", ["b.ts"]),
    );
    if (!decided.ok) throw decided.error;
    const applied = await dispatchInWorkspace(context, request(leftOnly));
    if (!applied.ok) throw applied.error;
    expect(applied.value.dispatched).toEqual([
      { node_id: "1.1", attempts: 1, passed: true },
    ]);
    expect(builderCalls(runTest)).toHaveLength(1);
  });

  it("stops dispatch retries when the architecture is reopened during an attempt", async () => {
    const { context, runTest, claims } = await setup({
      architectureFirst: true,
    });
    runTest.mockImplementationOnce(async () => {
      await reopenRight(context);
      return ok({ ...passRun, exit_code: 1 });
    });

    const dispatched = await dispatchInWorkspace(context, request(leftOnly));
    if (!dispatched.ok) throw dispatched.error;
    expect(dispatched.value.dispatched).toEqual([
      {
        node_id: "1.1",
        attempts: 1,
        passed: false,
        reason: expect.stringMatching(guidance),
      },
    ]);
    expect(builderCalls(runTest)).toHaveLength(1);
    expect(claims()).toEqual([]);
  });

  it("does not commit a passing submission if its architecture reopened during verification", async () => {
    const { context, runTest } = await setup({ architectureFirst: true });
    runTest.mockImplementationOnce(async () => {
      await reopenRight(context);
      return ok(passRun);
    });

    const submitted = await submitBuildInWorkspace(context, leftBuild);
    expect(!submitted.ok && messageOf(submitted.error)).toMatch(guidance);
    expect(runTest).toHaveBeenCalledOnce();
    const loaded = await context.store.read(scope.workspace, scope.operation);
    if (!loaded.ok) throw loaded.error;
    expect(loaded.value?.nodes["1.1"]?.build).toBeNull();
    expect(loaded.value?.nodes["1.2"]?.decision).toBeNull();
  });

  it("preserves repair preview and blocks repair and harden of a built leaf after reopening its sibling", async () => {
    const { context, runTest, briefs } = await setup({
      architectureFirst: true,
    });
    const submitted = await submitBuildInWorkspace(context, leftBuild);
    if (!submitted.ok) throw submitted.error;
    runTest.mockClear();
    await reopenRight(context);

    const repair = repairInventionInputSchema.parse({
      workspace: scope.workspace,
      ...leftOnly,
    });
    const preview = await repairInWorkspace(context, repair, {
      repair: repairNode,
    });
    if (!preview.ok) throw preview.error;
    expect(preview.value.repair.preview).toEqual([
      {
        node_id: "1.1",
        command: leftBuild.test_command,
        suspects: ["1.1"],
        omitted: 0,
      },
    ]);
    expect(preview.value.limitations).toEqual([
      expect.stringMatching(guidance),
    ]);

    const applied = await repairInWorkspace(
      context,
      { ...repair, apply: true },
      { repair: repairNode },
    );
    const { ports } = hardenFake([]);
    const hardened = await hardenInWorkspace(
      context,
      hardenRequest(leftOnly),
      undefined,
      ports,
    );
    expect(!applied.ok && messageOf(applied.error)).toMatch(guidance);
    expect(!hardened.ok && messageOf(hardened.error)).toMatch(guidance);
    expect(ports.survey).not.toHaveBeenCalled();
    expect(runTest).not.toHaveBeenCalled();
    expect(briefs.size).toBe(0);
  });
});

describe("architecture-first design changes during a build", () => {
  it("refuses the builder result and retry after the target receives new grounded research", async () => {
    const { context, runTest, claims } = await setup({
      architectureFirst: true,
    });
    runTest.mockImplementationOnce(async () => {
      await redesign(context, "1.1");
      return ok(passRun);
    });

    const dispatched = await dispatchInWorkspace(context, request(leftOnly));
    if (!dispatched.ok) throw dispatched.error;
    expect(dispatched.value.dispatched?.[0]).toMatchObject({
      node_id: "1.1",
      attempts: 1,
      passed: false,
      reason: expect.stringContaining("The design for node 1.1 changed"),
    });
    expect(runTest).toHaveBeenCalledOnce();
    expect(builderCalls(runTest)).toHaveLength(1);
    expect(claims()).toEqual([]);
  });

  it.each(["1.1", "1.2"])(
    "checks a passing submission against grounded research changes to %s",
    async (changedId) => {
      const { context, runTest } = await setup({ architectureFirst: true });
      runTest.mockImplementationOnce(async () => {
        await redesign(context, changedId);
        return ok(passRun);
      });

      const submitted = await submitBuildInWorkspace(context, leftBuild);
      if (changedId === "1.1") {
        expect(!submitted.ok && messageOf(submitted.error)).toContain(
          "The design for node 1.1 changed",
        );
      } else {
        expect(submitted.ok && submitted.value.build?.passed).toBe(true);
      }
    },
  );
});
