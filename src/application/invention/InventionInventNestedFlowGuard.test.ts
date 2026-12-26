import { describe, expect, it } from "vitest";
import { undeclaredImports } from "../../domain/invention/inventionImportAudit.js";
import { newDecisionGuard } from "../../domain/invention/inventionNamedPaths.js";
import {
  UNDECIDED,
  nestedLeaf,
  parentLedger,
} from "../../../tests/fixtures/invention/nestedWorkspaces.js";
import { unit } from "./InventionInventNestedFlow.fixture.js";

// The rules that keep the leaves of a parent out of the folder of its nested invention, through
// the real decide-time guard and the real import audit. The tree is the one of the nested flow
// tests (InventionInventNestedFlow.test.ts) once leaf 1.1, the nested invention in `left`, is
// pinned.

const PINNED = "d".repeat(64);

/** The parent of the flow tests with its nested leaf pinned; `right` is what node 1.2 holds. */
const tree = (right: { readonly decision: object | null }) =>
  parentLedger(nestedLeaf("left", { pinned: PINNED }), right);

/** A leaf with a file of its own that calls into the nested invention. */
const user = (dependsOn: string[]) => ({
  ...unit(["src/use.ts"], dependsOn),
  interface: "Calls the entry points of left/src/api.ts.",
});

describe("newDecisionGuard over a nested invention", () => {
  it("refuses a leaf that plans a file inside the nested folder", () => {
    const inside = unit(["left/src/extra.ts"], ["1.1"]);
    const result = newDecisionGuard("1.2", inside)(tree(UNDECIDED));
    expect(!result.ok && result.error.rule).toBe("file_owned_elsewhere");
    expect(!result.ok && result.error.message).toContain(
      "lies inside left, the folder of the nested invention of node 1.1",
    );
  });

  it("refuses a leaf whose interface names a file of the child without depending on the nested node", () => {
    const result = newDecisionGuard("1.2", user([]))(tree(UNDECIDED));
    expect(!result.ok && result.error.rule).toBe("undeclared_dependency");
    expect(!result.ok && result.error.message).toContain(
      "left/src/api.ts, which node 1.1 owns",
    );
  });

  it("accepts that leaf once depends_on names the nested node", () => {
    const result = newDecisionGuard("1.2", user(["1.1"]))(tree(UNDECIDED));
    expect(result.ok).toBe(true);
  });
});

describe("undeclaredImports over a nested invention", () => {
  const imports = new Map([["src/use.ts", ["left/src/api.ts"]]]);

  it("refuses an import of a file of the child without the dependency", () => {
    const ledger = tree({ decision: user([]) });
    const result = undeclaredImports(ledger, "1.2", imports);
    expect(!result.ok && result.error.rule).toBe("undeclared_dependency");
    expect(!result.ok && result.error.message).toContain(
      "imports left/src/api.ts, owned by node 1.1",
    );
  });

  it("accepts the import once depends_on names the nested node", () => {
    const ledger = tree({ decision: user(["1.1"]) });
    expect(undeclaredImports(ledger, "1.2", imports).ok).toBe(true);
  });
});
