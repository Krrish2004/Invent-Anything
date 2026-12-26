/**
 * Isolate a claude planner or builder run from the user's own Claude Code setup (CLAUDE.md files,
 * skills, plugins, hooks and MCP servers): IA's brief carries everything the run needs, and that
 * setup can be very large (a real run started with about 265,000 context tokens; isolated, about
 * 2,500). `--bare` authenticates only with `ANTHROPIC_API_KEY` (or an apiKeyHelper), never with an
 * OAuth login, so it is used only when that key is set; otherwise `--safe-mode` disables the same
 * customizations while auth, built-in tools and permissions work normally.
 */
export const bareFlags = (
  env: Readonly<Record<string, string | undefined>>,
): string[] =>
  (env.ANTHROPIC_API_KEY ?? "") === "" ? ["--safe-mode"] : ["--bare"];
