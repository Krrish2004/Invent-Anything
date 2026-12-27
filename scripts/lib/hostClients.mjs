import { existsSync } from "node:fs";
import { join } from "node:path";

// Detection is based on client-specific local marker paths. Missing evidence is unknown.
const manual = [
  ["claude_desktop", "Claude Desktop"],
  ["cline", "Cline CLI"],
  ["devin", "Devin", ".config/devin"],
  ["opencode", "OpenCode", ".config/opencode"],
  ["copilot_cli", "GitHub Copilot CLI", ".copilot"],
  ["commandcode", "Command Code"],
  ["qwen_code", "Qwen Code", ".qwen"],
  ["kimi", "Kimi Code", ".kimi-code"],
  ["vscode", "VS Code"],
  ["trae", "Trae"],
  ["lm_studio", "LM Studio", ".lmstudio"],
  ["grok_build", "Grok Build", ".grok"],
  ["omp", "OMP", ".omp"],
  ["pi", "Pi", ".pi/agent"],
  ["hermes", "Hermes", ".hermes"],
  ["qoder", "Qoder", ".qoder"],
  ["zcode", "ZCode", ".zcode/cli"],
  ["dsh", "DeepSeek Harness"],
  ["freebuff", "FreeBuff", ".config/freebuff-desktop"],
  ["kiro", "Kiro", ".kiro"],
  ["mastracode", "Mastra Code"],
  ["zed", "Zed"],
  ["amp", "Amp"],
  ["mcporter", "MCPorter"],
  ["fx", "FX"],
  ["junie", "Junie"],
  ["goose", "Goose", ".config/goose"],
  ["kilo", "Kilo Code"],
  ["muse", "Muse"],
  ["vibe", "Mistral Vibe"],
  ["grok_bot", "Grok Bot"],
];

export const clientId = (id) => (id === "claude" ? "claude_code" : id);

const jsonHost = (
  title,
  settings,
  marker,
  { skills, identityFields = ["url"], type } = {},
) => ({
  title,
  config: (home, env) => join(marker(home, env), settings),
  skills,
  marker,
  identityFields,
  type,
  key: "mcpServers",
});

const under =
  (...components) =>
  (home) =>
    join(home, ...components);
const gemini = (home, env) => env.GEMINI_CLI_HOME || home;
const factory = (home, env) =>
  join(env.FACTORY_HOME_OVERRIDE || home, ".factory");

export const automaticHosts = {
  codex: {
    title: "Codex",
    config: (home, env) =>
      join(env.CODEX_HOME || join(home, ".codex"), "config.toml"),
    skills: (home) => join(home, ".agents", "skills"),
    marker: (home, env) => env.CODEX_HOME || join(home, ".codex"),
    key: "mcp_servers",
  },
  claude_code: {
    title: "Claude Code",
    config: (home, env) => join(env.CLAUDE_CONFIG_DIR || home, ".claude.json"),
    skills: (home, env) =>
      join(env.CLAUDE_CONFIG_DIR || join(home, ".claude"), "skills"),
    marker: (home, env) => env.CLAUDE_CONFIG_DIR || join(home, ".claude"),
    type: "stdio",
    identityFields: ["url"],
    key: "mcpServers",
  },
  cursor: {
    title: "Cursor",
    config: (home) => join(home, ".cursor", "mcp.json"),
    skills: (home) => join(home, ".cursor", "skills"),
    marker: (home) => join(home, ".cursor"),
    type: "stdio",
    identityFields: ["url"],
    key: "mcpServers",
  },
  codebuddy: jsonHost("CodeBuddy", "mcp.json", under(".codebuddy"), {
    skills: under(".codebuddy", "skills"),
    type: "stdio",
  }),
  gemini_cli: jsonHost(
    "Gemini CLI",
    "settings.json",
    (home, env) => join(gemini(home, env), ".gemini"),
    {
      skills: (home, env) => join(gemini(home, env), ".agents", "skills"),
      identityFields: ["url", "httpUrl"],
    },
  ),
  windsurf: jsonHost(
    "Windsurf",
    "mcp_config.json",
    under(".codeium", "windsurf"),
    { identityFields: ["serverUrl", "url"] },
  ),
  antigravity: jsonHost(
    "Antigravity",
    "mcp_config.json",
    under(".gemini", "config"),
    {
      skills: under(".gemini", "config", "skills"),
      identityFields: ["serverUrl", "url"],
    },
  ),
  workbuddy: jsonHost("WorkBuddy", "mcp.json", under(".workbuddy"), {
    skills: under(".workbuddy", "skills"),
  }),
  droid: jsonHost("Factory Droid", "mcp.json", factory, {
    skills: (home, env) => join(factory(home, env), "skills"),
    type: "stdio",
  }),
};

export const clientRoutes = (home, environment) => [
  ...Object.entries(automaticHosts).map(([id, host]) => {
    const config = host.config(home, environment);
    const marker = host.marker(home, environment);
    return {
      id,
      title: host.title,
      route: "automatic",
      detected:
        existsSync(id === "antigravity" ? config : marker) || existsSync(config)
          ? true
          : null,
      config_path: config,
      skills_path: host.skills?.(home, environment) ?? null,
      ...(id === "cursor"
        ? {
            plugin_route:
              "The IA Cursor plugin is an alternative to automatic MCP registration. Use one registration per server.",
          }
        : {}),
    };
  }),
  ...manual.map(([id, title, marker]) => ({
    id,
    title,
    route: "manual",
    detected:
      marker !== undefined && existsSync(join(home, marker)) ? true : null,
    instruction:
      "In this client's supported settings, add both local stdio MCP commands and import the skills if supported. Adapt the command and args pairs to its configuration format. Consult the client before enabling providers or project-wide settings.",
  })),
];
