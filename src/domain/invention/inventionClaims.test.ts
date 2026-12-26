import { describe, expect, it } from "vitest";
import {
  claimBlocks,
  claimNode,
  inventionClaimsSchema,
  liveClaims,
  releaseClaim,
} from "./inventionClaims.js";
import type { InventionClaim } from "./inventionClaims.js";
import { ownerAgent } from "./inventionRunOwners.js";
import type { InventionNodeStatus } from "./inventionStatus.js";

const NOW = new Date("2026-01-01T00:00:00.000Z");
const LATER = new Date("2026-01-01T00:10:00.000Z");
const statuses = new Map<string, InventionNodeStatus>([
  ["1", "waiting"],
  ["1.1", "ready_to_build"],
  ["1.2", "ready_to_build"],
  ["1.1.1", "complete"],
  ["1.1.2", "blocked"],
]);
const claim = (
  node_id: string,
  agent: string,
  expires_at = "2026-01-01T00:05:00.000Z",
): InventionClaim => ({
  node_id,
  agent,
  claimed_at: "2026-01-01T00:00:00.000Z",
  expires_at,
});
const req = (agent: string, node_id?: string, now = NOW) => ({
  ...(node_id === undefined ? {} : { node_id }),
  agent,
  now,
  ttl_ms: 60_000,
});

describe("liveClaims", () => {
  it("drops expired claims", () => {
    const claims = [claim("1.1", "a"), claim("1.2", "b")];
    expect(liveClaims(claims, NOW)).toHaveLength(2);
    expect(liveClaims(claims, LATER)).toEqual([]);
  });

  it.each(["42", ""])(
    "keeps dispatch ownership beyond expiry until explicit release or recovery (start %s)",
    (started) => {
      const agent = ownerAgent({ pid: 17, started }, 1);
      const held = claim("1.1", agent);
      const claims = [held, claim("1.2", "ia-dispatch-2")];
      expect(liveClaims(claims, LATER)).toEqual([held]);
      expect(claimBlocks(claims, "1.1", undefined, LATER)?.rule).toBe(
        "claimed_elsewhere",
      );
      expect(claimBlocks(claims, "1.1", agent, LATER)).toBeNull();
      const next = claimNode(claims, statuses, req("b", undefined, LATER));
      if (!next.ok) throw new Error(next.error.message);
      expect(next.value.claim.node_id).toBe("1.2");
      expect(next.value.claims).toEqual([held, next.value.claim]);
      expect(releaseClaim([held], "1.1", agent)).toEqual({
        ok: true,
        value: [],
      });
    },
  );
});

describe("claimNode", () => {
  it("claims a named ready node with an expiry", () => {
    const result = claimNode([], statuses, req("a", "1.2"));
    expect(result.ok && result.value.claim).toEqual({
      node_id: "1.2",
      agent: "a",
      claimed_at: "2026-01-01T00:00:00.000Z",
      expires_at: "2026-01-01T00:01:00.000Z",
    });
  });

  it("refuses unknown, waiting and other non-ready nodes", () => {
    const rule = (id: string) => {
      const r = claimNode([], statuses, req("a", id));
      return r.ok ? null : r.error.rule;
    };
    expect(rule("1.9")).toBe("unknown_node");
    expect(rule("1")).toBe("upstream_incomplete");
    expect(rule("1.1.2")).toBe("not_buildable");
    expect(rule("1.1.1")).toBe("not_buildable");
  });

  it("refuses another agent's live claim, naming agent and expiry", () => {
    const r = claimNode([claim("1.2", "b")], statuses, req("a", "1.2"));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.rule).toBe("claimed_elsewhere");
      expect(r.error.message).toContain("b");
      expect(r.error.message).toContain("2026-01-01T00:05:00.000Z");
    }
  });

  it("renews the same agent's claim and takes over an expired one", () => {
    const renewed = claimNode([claim("1.2", "a")], statuses, req("a", "1.2"));
    expect(renewed.ok && renewed.value.claims).toHaveLength(1);
    const taken = claimNode(
      [claim("1.2", "b")],
      statuses,
      req("a", "1.2", LATER),
    );
    expect(taken.ok && taken.value.claims.map((c) => c.agent)).toEqual(["a"]);
  });

  it("picks the first free ready node in pre-order", () => {
    const first = claimNode([], statuses, req("a"));
    expect(first.ok && first.value.claim.node_id).toBe("1.1");
    const second = claimNode([claim("1.1", "b")], statuses, req("a"));
    expect(second.ok && second.value.claim.node_id).toBe("1.2");
    const own = claimNode([claim("1.1", "a")], statuses, req("a"));
    expect(own.ok && own.value.claim.node_id).toBe("1.1");
  });

  it("refuses with nothing_to_claim when none is free", () => {
    const claims = [claim("1.1", "b"), claim("1.2", "b")];
    const r = claimNode(claims, statuses, req("a"));
    expect(!r.ok && r.error.rule).toBe("nothing_to_claim");
  });
});

describe("releaseClaim", () => {
  it("removes the agent's claim and refuses another agent's", () => {
    const claims = [claim("1.1", "a"), claim("1.2", "b")];
    const ok = releaseClaim(claims, "1.1", "a");
    expect(ok.ok && ok.value.map((c) => c.node_id)).toEqual(["1.2"]);
    const refused = releaseClaim(claims, "1.2", "a");
    expect(!refused.ok && refused.error.rule).toBe("claimed_elsewhere");
  });
});

describe("claimBlocks", () => {
  const claims = [claim("1.1", "a")];
  it("blocks other or unnamed agents only while the claim is live", () => {
    expect(claimBlocks(claims, "1.1", "b", NOW)?.rule).toBe(
      "claimed_elsewhere",
    );
    expect(claimBlocks(claims, "1.1", undefined, NOW)?.rule).toBe(
      "claimed_elsewhere",
    );
    expect(claimBlocks(claims, "1.1", "a", NOW)).toBeNull();
    expect(claimBlocks(claims, "1.2", "b", NOW)).toBeNull();
    expect(claimBlocks(claims, "1.1", "b", LATER)).toBeNull();
  });
});

describe("inventionClaimsSchema", () => {
  it("accepts claims and caps the list at 512", () => {
    expect(inventionClaimsSchema.safeParse([claim("1.1", "a")]).success).toBe(
      true,
    );
    const many = Array.from({ length: 513 }, () => claim("1.1", "a"));
    expect(inventionClaimsSchema.safeParse(many).success).toBe(false);
    expect(
      inventionClaimsSchema.safeParse([{ ...claim("1", "a"), extra: 1 }])
        .success,
    ).toBe(false);
  });
});

describe("claimNode with stale nodes", () => {
  const withStale = new Map<string, InventionNodeStatus>([
    ["1", "waiting"],
    ["1.1", "stale"],
    ["1.2", "complete"],
  ]);

  it("claims a named stale node", () => {
    const result = claimNode([], withStale, req("a", "1.1"));
    expect(result.ok && result.value.claim.node_id).toBe("1.1");
  });

  it("claims the first stale node when none is named", () => {
    const result = claimNode([], withStale, req("a"));
    expect(result.ok && result.value.claim.node_id).toBe("1.1");
  });

  it("still refuses a complete node", () => {
    const result = claimNode([], withStale, req("a", "1.2"));
    expect(!result.ok && result.error.rule).toBe("not_buildable");
  });
});
