import { describe, expect, it } from "vitest";
import {
  inventInputSchema,
  type InventInput,
} from "./inventionInventRequests.js";
import {
  NESTED_GOAL_MARK,
  nestedChildRequest,
  nestedGoal,
  type NestedPart,
} from "./inventionNestedRequest.js";

const HEAD = "Interface the larger invention relies on:";
const LIMIT = 4000;
const WORKSPACE = "/work/kernel/mm";
const NO_BUDGET = "no budget is left for the nested invention";

const part = (over: Partial<NestedPart> = {}): NestedPart => ({
  title: "Memory manager",
  goal: "Hand out and take back page frames.",
  interface: "mm/src/pfa.h declares pfa_alloc() and pfa_free().",
  path: "mm",
  ...over,
});

/** The interface as the goal shows it: the text after the interface line. */
const shown = (over: Partial<NestedPart>): string => {
  const goal = nestedGoal(part(over));
  return goal.slice(goal.indexOf(HEAD) + HEAD.length + 1);
};

const parent = (over: Record<string, unknown> = {}): InventInput =>
  inventInputSchema.parse({
    workspace: "/work/kernel",
    name: "Kernel",
    goal: "Boot and print a banner.",
    ...over,
  });

type From = Parameters<typeof nestedChildRequest>[0];

const child = (from: From): InventInput => {
  const result = nestedChildRequest(from);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const errorOf = (from: From): string => {
  const result = nestedChildRequest(from);
  return result.ok ? "" : result.error;
};

describe("nestedGoal text", () => {
  it("holds the goal, the mark, the folder rule and the interface, in that order", () => {
    const goal = nestedGoal(part());
    expect(goal.startsWith("Hand out and take back page frames.\n\n")).toBe(
      true,
    );
    expect(goal).toContain(`This invention is ${NESTED_GOAL_MARK}.`);
    expect(goal).toContain("lives in its own folder");
    expect(goal).toContain("relative to that folder");
    expect(goal).toContain("cannot use files outside it");
    expect(goal.indexOf(NESTED_GOAL_MARK)).toBeLessThan(goal.indexOf(HEAD));
    expect(
      goal.endsWith(
        `\n\n${HEAD}\nsrc/pfa.h declares pfa_alloc() and pfa_free().`,
      ),
    ).toBe(true);
  });

  it("removes the folder prefix only where a path starts", () => {
    const text =
      "mm/src/a.h, `mm/src/b.h`, (mm/c.h) and <mm/d.h>\nmm/e.h; but comm/x, drivers/mm/y, x-mm/z, a.mm/q, _mm/r and 9mm/s stay";
    expect(shown({ interface: text })).toBe(
      "src/a.h, `src/b.h`, (c.h) and <d.h>\ne.h; but comm/x, drivers/mm/y, x-mm/z, a.mm/q, _mm/r and 9mm/s stay",
    );
  });

  it("matches the folder as text, not as a pattern", () => {
    expect(shown({ path: "a.b", interface: "a.b/x.h and axb/y.h" })).toBe(
      "x.h and axb/y.h",
    );
    expect(shown({ path: "c++", interface: "c++/x.h and ccc/y.h" })).toBe(
      "x.h and ccc/y.h",
    );
    expect(shown({ path: "(v1)", interface: "(v1)/x.h and v1/y.h" })).toBe(
      "x.h and v1/y.h",
    );
  });

  it("takes a folder whose name holds a hyphen", () => {
    const text = "virtio-gpu/v.h and x-virtio-gpu/y.h";
    expect(shown({ path: "virtio-gpu", interface: text })).toBe(
      "v.h and x-virtio-gpu/y.h",
    );
  });

  it("names the folder itself as ./ where no name follows the prefix", () => {
    const text = "lives in mm/ and `mm/` holds mm/a.h and mm/.config";
    expect(shown({ interface: text })).toBe(
      "lives in ./ and `./` holds a.h and ./.config",
    );
    expect(shown({ interface: "Everything is in mm/." })).toBe(
      "Everything is in ./.",
    );
    expect(shown({ interface: "mm/mm/a.h and mm/" })).toBe("mm/a.h and ./");
  });

  it("makes the paths of the goal relative to the folder too", () => {
    const goal = nestedGoal(part({ goal: "Implement mm/src/pfa.c in mm/." }));
    expect(goal.startsWith("Implement src/pfa.c in ./.\n\n")).toBe(true);
    const other = nestedGoal(part({ goal: "Use comm/x and drivers/mm/y." }));
    expect(other.startsWith("Use comm/x and drivers/mm/y.\n\n")).toBe(true);
  });

  it("takes a folder two levels down, a ./ start and a trailing slash", () => {
    const text = "drivers/gpu/src/v.h, drivers/net/n.h and gpu/g.h";
    expect(shown({ path: "drivers/gpu", interface: text })).toBe(
      "src/v.h, drivers/net/n.h and gpu/g.h",
    );
    expect(shown({ path: "./mm/" })).toBe(
      "src/pfa.h declares pfa_alloc() and pfa_free().",
    );
  });

  it("leaves the interface alone when the folder is empty or the workspace itself", () => {
    const text = "/usr/include/x.h and mm/a.h";
    for (const path of ["", ".", "./", "/"])
      expect(shown({ path, interface: text })).toBe(text);
  });

  it("has no interface line when the interface is blank", () => {
    const goal = nestedGoal(part({ interface: " \n " }));
    expect(goal).not.toContain(HEAD);
    expect(goal).toContain(NESTED_GOAL_MARK);
    expect(goal.endsWith("cannot use files outside it.")).toBe(true);
  });
});

describe("nestedGoal length", () => {
  it("never passes the goal limit, whatever the lengths", () => {
    const lengths = [1, 1800, 1900, LIMIT, 20_000];
    for (const goalLength of lengths)
      for (const interfaceLength of [0, ...lengths]) {
        const goal = nestedGoal(
          part({
            goal: "g".repeat(goalLength),
            interface: "i".repeat(interfaceLength),
          }),
        );
        expect(goal.length).toBeLessThanOrEqual(LIMIT);
        expect(goal).toContain(NESTED_GOAL_MARK);
        expect(inventInputSchema.shape.goal.safeParse(goal).success).toBe(true);
      }
  });

  it("gives each piece half of the room when both are long", () => {
    const goal = nestedGoal(
      part({ goal: "g".repeat(LIMIT), interface: "i".repeat(LIMIT) }),
    );
    const [kept = ""] = goal.split("\n\n");
    const rest = goal.slice(goal.indexOf(HEAD) + HEAD.length + 1);
    expect(goal.length).toBe(LIMIT);
    expect(kept.endsWith("g…")).toBe(true);
    expect(rest.endsWith("i…")).toBe(true);
    expect(Math.abs(kept.length - rest.length)).toBeLessThanOrEqual(1);
  });

  it("leaves the room a short piece does not use to the other", () => {
    const longGoal = nestedGoal(
      part({ goal: "g".repeat(LIMIT), interface: "src/a.h" }),
    );
    expect(longGoal.endsWith(`${HEAD}\nsrc/a.h`)).toBe(true);
    expect(longGoal.length).toBe(LIMIT);
    const longInterface = nestedGoal(
      part({ goal: "Boot.", interface: "i".repeat(LIMIT) }),
    );
    expect(longInterface.startsWith("Boot.\n\n")).toBe(true);
    expect(longInterface.length).toBe(LIMIT);
  });

  it("keeps a goal that fits whole", () => {
    const goal = nestedGoal(part({ goal: "g".repeat(1000) }));
    expect(goal.startsWith(`${"g".repeat(1000)}\n\n`)).toBe(true);
    expect(goal).not.toContain("…");
  });

  it("never cuts a surrogate pair in half", () => {
    const pairs = "\u{1F600}".repeat(3000);
    // The second start shifts every cut by one, so both an even and an odd cut are tried.
    for (const start of ["", "x"]) {
      const goal = nestedGoal(
        part({ goal: `${start}${pairs}`, interface: `${start}${pairs}` }),
      );
      expect(goal.length).toBeLessThanOrEqual(LIMIT);
      expect(/\p{Cs}/u.test(goal)).toBe(false);
    }
  });
});

describe("nestedChildRequest fields", () => {
  it("fills every field from the part, the request and the budget", () => {
    const request = parent({
      max_nodes: 7,
      rounds: 3,
      verify: false,
      runner: "node",
      max_usd: 50,
    });
    const value = child({
      part: part({ runner: "c" }),
      workspace: WORKSPACE,
      request,
      budgetUsd: 12.5,
    });
    expect(value).toMatchObject({
      workspace: WORKSPACE,
      name: "Memory manager",
      goal: nestedGoal(part()),
      max_nodes: 7,
      rounds: 3,
      verify: false,
      runner: "c",
      max_usd: 12.5,
    });
    expect("planner" in value).toBe(false);
    expect("builder" in value).toBe(false);
  });

  it("takes the request's runner when the part has none", () => {
    const request = parent({ runner: "kernel" });
    const value = child({ part: part(), workspace: WORKSPACE, request });
    expect(value.runner).toBe("kernel");
  });

  it("sends no runner and no budget when there is none", () => {
    const request = parent({ max_usd: 50 });
    const value = child({ part: part(), workspace: WORKSPACE, request });
    expect("runner" in value).toBe(false);
    // The child gets what is left of the budget, never the parent's whole budget.
    expect("max_usd" in value).toBe(false);
    expect(value).toMatchObject({ max_nodes: 100, rounds: 20, verify: true });
  });

  it("builds a valid request from the longest inputs", () => {
    const longest = part({
      title: "t".repeat(200),
      goal: "g".repeat(LIMIT),
      interface: "i".repeat(LIMIT),
    });
    const value = child({
      part: longest,
      workspace: WORKSPACE,
      request: parent(),
    });
    expect(value.name).toBe(longest.title);
    expect(value.goal.length).toBeLessThanOrEqual(LIMIT);
  });
});

describe("nestedChildRequest planner and builder", () => {
  const config = {
    planner: {
      preset: "claude",
      model: "haiku",
      timeout_ms: 1000,
      attempts: 1,
    },
    builder: {
      command: ["build-it"],
      concurrency: 2,
      timeout_ms: 5000,
      attempts: 1,
    },
  };

  it("uses the config's planner and builder when the request has none", () => {
    const value = child({
      part: part(),
      workspace: WORKSPACE,
      request: parent(),
      config,
    });
    expect(value.planner).toMatchObject(config.planner);
    expect(value.builder).toMatchObject(config.builder);
  });

  it("lets the request's planner and builder win over the config's", () => {
    const request = parent({
      planner: { preset: "claude", model: "opus" },
      builder: { preset: "claude", model: "sonnet" },
    });
    const value = child({
      part: part(),
      workspace: WORKSPACE,
      request,
      config,
    });
    expect(value.planner).toEqual(request.planner);
    expect(value.builder).toEqual(request.builder);
    expect(value.planner?.model).toBe("opus");
    expect(value.builder?.model).toBe("sonnet");
  });

  it("takes each of the two from where it is set", () => {
    const request = parent({ planner: { preset: "claude", model: "opus" } });
    const value = child({
      part: part(),
      workspace: WORKSPACE,
      request,
      config: { builder: config.builder },
    });
    expect(value.planner?.model).toBe("opus");
    expect(value.builder?.command).toEqual(["build-it"]);
  });
});

describe("nestedChildRequest run options", () => {
  it("does not opt a child into nesting, repairs or waiting by default", () => {
    for (const request of [
      parent(),
      parent({ nested: false, repair: false }),
    ]) {
      const value = child({ part: part(), workspace: WORKSPACE, request });
      expect(value).not.toHaveProperty("nested");
      expect(value).not.toHaveProperty("repair");
      expect(value).not.toHaveProperty("wait_limit_minutes");
    }
  });

  it("forwards the parent's run options and lets a part select kernel64", () => {
    const options = { nested: true, repair: true, wait_limit_minutes: 5 };
    const value = child({
      part: part({ runner: "kernel64" }),
      workspace: WORKSPACE,
      request: parent({ ...options, runner: "kernel" }),
    });
    expect(value).toMatchObject({ ...options, runner: "kernel64" });
  });
});

describe("nestedChildRequest refusals", () => {
  it("names the first bad field instead of throwing", () => {
    const request = parent();
    const relative = { part: part(), workspace: "mm", request };
    expect(nestedChildRequest(relative)).toEqual({
      ok: false,
      error: "workspace: must be an absolute local filesystem path",
    });
    const tooMuch = { ...relative, workspace: WORKSPACE, budgetUsd: 20_000 };
    expect(errorOf(tooMuch)).toMatch(/^max_usd: \S/u);
    const longTitle = part({ title: "t".repeat(201) });
    expect(errorOf({ part: longTitle, workspace: WORKSPACE, request })).toMatch(
      /^name: \S/u,
    );
  });

  it("says that no budget is left instead of naming max_usd", () => {
    const base = { part: part(), workspace: WORKSPACE, request: parent() };
    for (const budgetUsd of [0, -0.25])
      expect(errorOf({ ...base, budgetUsd })).toBe(NO_BUDGET);
    // A cent that is left is still a budget.
    expect(child({ ...base, budgetUsd: 0.01 }).max_usd).toBe(0.01);
  });

  it("names the place inside a bad config", () => {
    const error = errorOf({
      part: part(),
      workspace: WORKSPACE,
      request: parent(),
      config: { planner: { preset: "claude", attempts: 9 } },
    });
    expect(error).toMatch(/^planner\.attempts: \S/u);
  });
});
