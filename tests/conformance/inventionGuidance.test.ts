import { IA_TOOL_FAMILIES } from "../../src/config/iaMcpDiscoverySettings.js";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { CLI_COMMAND_NAMES } from "../../src/cliCommandNames.js";
import { INVENTION_TOOL_CONTRACTS } from "../../src/contracts/invention/inventionToolContracts.js";
import { PROMPT_CONTRACTS } from "../../src/contracts/promptContracts.js";

const README = "README.md";
const GUIDE_DIRECTORY = "docs/guides/invention";
const GUIDE = join(GUIDE_DIRECTORY, "invent-anything.md");
const SOURCE_SKILL_DIRECTORY = ".agents/skills/invent-anything";
const PACKAGED_SKILL_DIRECTORY = "skills/invent-anything";
const SKILL = "SKILL.md";
const LEDGER_WORKFLOW = "references/ledger-workflow.md";

const TOOL_NAMES = INVENTION_TOOL_CONTRACTS.map(({ name }) => name);
const WORKFLOW_IDS = PROMPT_CONTRACTS.map(({ name }) => name);
const ALLOWED = new Set<string>([
  ...IA_TOOL_FAMILIES,
  ...TOOL_NAMES,
  ...CLI_COMMAND_NAMES,
  ...WORKFLOW_IDS,
]);

async function read(path: string): Promise<string> {
  return readFile(path, "utf8");
}

async function readGuides(): Promise<ReadonlyMap<string, string>> {
  const filenames = (await readdir(GUIDE_DIRECTORY)).filter((name) =>
    name.endsWith(".md"),
  );
  return new Map(
    await Promise.all(
      filenames.map(async (filename) => {
        const path = join(GUIDE_DIRECTORY, filename);
        return [path, await read(path)] as const;
      }),
    ),
  );
}

async function readSkill(directory: string) {
  const [skill, workflow] = await Promise.all([
    read(join(directory, SKILL)),
    read(join(directory, LEDGER_WORKFLOW)),
  ]);
  return { skill, workflow };
}

/** Check identifiers in backticks and executable examples. */
function inventionTokens(text: string): string[] {
  return [
    ...text.matchAll(/(?:`|\bia[ \t]+)([\w-]*invention[\w-]*)/gu),
  ].flatMap(([, name]) => (name === undefined ? [] : [name]));
}

describe("invention guidance", () => {
  it("explains kept files, red checks and mutant timeouts in the workflow guide", async () => {
    const text = (await read(GUIDE)).replace(/\s+/gu, " ");
    expect(text).toContain("exact planned paths or implied boot inputs");
    expect(text).toContain("`unattributed`");
    expect(text).toContain("finish with a nonzero exit code");
    expect(text).toContain("`harden.leaves` or `repair.nodes`");
    expect(text).toContain("timeout counts as a killed mutant");
  });

  it("keeps the source and packaged skill connected to the same ledger guidance", async () => {
    const [source, packaged] = await Promise.all([
      readSkill(SOURCE_SKILL_DIRECTORY),
      readSkill(PACKAGED_SKILL_DIRECTORY),
    ]);
    expect(packaged).toEqual(source);
    expect(packaged.skill).toContain(`](${LEDGER_WORKFLOW})`);
    expect(packaged.skill).toContain("expected_revision");
    const workflow = packaged.workflow.replace(/\s+/gu, " ");
    expect(workflow).toContain("claim identity when submitting");
    expect(workflow).toContain("overlapping red or mutation checks isolated");
    expect(workflow).toContain(
      "Treat timeout, cancellation, runner failure, and a failure to record the build as incomplete",
    );
  });

  it("links the current guides and packaged skill from the standalone entry points", async () => {
    const readme = await read(README);
    expect(readme).toContain("](docs/guides/invention/invent-anything.md)");
    expect(readme).toContain("](docs/README.md)");
    expect(readme).toContain("](skills/invent-anything/SKILL.md)");
    expect(await read("docs/README.md")).toContain(
      "](guides/invention/invent-anything.md)",
    );
  });

  it("uses registered command and tool names in current user guidance", async () => {
    const guidance = new Map(await readGuides());
    for (const path of [
      README,
      join(SOURCE_SKILL_DIRECTORY, SKILL),
      join(SOURCE_SKILL_DIRECTORY, LEDGER_WORKFLOW),
    ]) {
      guidance.set(path, await read(path));
    }
    for (const [path, text] of guidance) {
      const unknown = inventionTokens(text).filter(
        (token) => !ALLOWED.has(token),
      );
      expect(unknown, path).toEqual([]);
      expect(text, path).not.toMatch(
        /\brea(?:-agents)?\s+(?:invent\b|mcp\b|[a-z-]*invention[a-z-]*\b)/u,
      );
    }
  });

  it("documents every shared tool and registered CLI command", async () => {
    const guideTokens = inventionTokens(await read(GUIDE));
    const allGuides = [...(await readGuides()).values()].join("\n");
    const commandTokens = new Set(allGuides.match(/[\w-]+/gu));
    for (const tool of TOOL_NAMES) {
      expect(guideTokens, tool).toContain(tool);
    }
    for (const command of CLI_COMMAND_NAMES) {
      expect(commandTokens, command).toContain(command);
    }
  });

  it("documents workflow discovery through the MCP tool and CLI", async () => {
    const guides = [...(await readGuides()).values()].join("\n");
    expect(guides).toContain("`guided_workflows`");
    expect(guides).toContain("ia guided-workflows");
  });

  it("documents every guided workflow in the main invention guide", async () => {
    const guideTokens = new Set((await read(GUIDE)).match(/[\w-]+/gu));
    for (const id of WORKFLOW_IDS) expect(guideTokens, id).toContain(id);
  });
});
