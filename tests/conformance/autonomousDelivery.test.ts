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

it("distinguishes discovery, automatic builds and real builder execution", () => {
  const guide = (name: string) =>
    renderGuidedPrompt(
      PROMPT_CONTRACTS.find((p) => p.name === name)!,
      { workspace: "/work" },
    );
  const adoption = guide("adopt_and_extend");
  expect(adoption).toContain("apply:false");
  expect(adoption).toContain("architecture_first: true");
  expect(adoption).toContain("build:false");
  const verify = guide("verify_delivery");
  expect(verify).toContain("without a preview");
  expect(verify).toContain("matching event replay");
  expect(verify).toContain("verification.ok");
});

it("keeps reference selection and missing-material requests with the host", () => {
  for (const name of [
    "invent_anything",
    "design_architecture",
    "research_module",
    "acquire_reference",
    "create_toolset",
    "adopt_and_extend",
  ]) {
    const prompt = PROMPT_CONTRACTS.find((p) => p.name === name)!;
    const guide = renderGuidedPrompt(prompt, { workspace: "/work" });
    expect(guide, name).toContain("frontier model owns reference discovery");
    expect(guide, name).toMatch(
      /GitHub[\s\S]*torrent_find[\s\S]*ask the user[\s\S]*Continue independent work/,
    );
  }
  const resume = PROMPT_CONTRACTS.find((p) => p.name === "resume_invention")!;
  expect(resume.arguments).toHaveProperty("artifact_path");
  expect(renderGuidedPrompt(resume, { workspace: "/work" })).toContain(
    "user-supplied artifact",
  );
});
