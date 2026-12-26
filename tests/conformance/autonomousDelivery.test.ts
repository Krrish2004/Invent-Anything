import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import {
  PROMPT_CONTRACTS,
  renderGuidedPrompt,
} from "../../src/contracts/promptContracts.js";
const path = "docs/specs/invention/autonomous-delivery";
const read = (file: string) => readFile(file, "utf8");
it("keeps the mission, ownership map, remaining work and host entry points linked", async () => {
  const [spec, plan, tasks] = await Promise.all(
    ["spec", "plan", "tasks"].map((name) => read(path + "/" + name + ".md")),
  );
  for (let n = 1; n <= 8; n++) {
    const id = "AD-0" + n;
    expect(spec).toContain("## " + id);
    expect(plan).toContain("| " + id);
    expect(tasks).toContain(id);
  }
  for (const file of [
    "AGENTS.md",
    "README.md",
    "skills/invent-anything/SKILL.md",
    ...["planner", "builder", "verifier"].flatMap((role) => [
      ".claude/agents/ia-" + role + ".md",
      ".codex/agents/ia-" + role + ".toml",
    ]),
  ]) {
    expect(await read(file), file).toContain(path + "/spec.md");
  }
  expect(await read("CLAUDE.md")).toContain("@AGENTS.md");
  expect(await read("docs/README.md")).toContain("autonomous-delivery/spec.md");
});
it("guides hosts through architecture, recursive research, tooling and parent acceptance in order", () => {
  const prompt = PROMPT_CONTRACTS.find((p) => p.name === "invent_anything")!;
  const rendered = renderGuidedPrompt(prompt, {
    name: "Example",
    workspace: "/work",
  });
  let previous = -1;
  for (const step of [
    "architecture_first: true",
    "REA MCP",
    "research each child",
    "architecture.ready",
    "tool_creator action automate",
    "Return to the parent project",
    "submit_invention_build",
    "original acceptance checks",
    "ledger replay",
  ]) {
    const index = rendered.indexOf(step, previous + 1);
    expect(index, step).toBeGreaterThan(previous);
    previous = index;
  }
  expect(rendered).toContain("explicit blocker");
});
