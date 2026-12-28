# Using IA from a coding session

Connect your coding client to `ia mcp` for architecture, builds and verification, and to `ia research mcp` for reference analysis and evidence export. Check both servers with `ia doctor --check-mcp --json`. Use `ia capabilities --json` to find client setup routes and `ia providers --json` to inspect locally discoverable executables. [Installation](../../installation.md) · [MCP discovery](mcp-discovery.md)

For a managed installation, preview client changes with `ia setup --json`, a release change with `ia update --json` or removal with `ia uninstall --json`. Review the affected clients and paths before adding `--apply`. [Update and rollback](../../installation.md)

## Choose a workflow

Run `ia guided-workflows --json` or call `guided_workflows` in the engineering session. Start an architecture-first project for a new goal, paper or specification. When resuming, use the original objective and the same absolute workspace. Read the current revision, phase and next action with `get_project_context` before making changes. [Guided workflows](invent-anything.md#guided-workflows) · [Resume and review project records](project-operations.md#navigate-and-resume)

## Find an installed instruction

```sh
ia guidance --query "architecture" --limit 3 --json
ia guidance --action read --locator "$LOCATOR" --json
```

Use the returned locator to read the full section. The MCP equivalents are `search_guidance` and `read_guidance_section`. For another page, repeat the search with the returned `next_cursor` as `--cursor`. Search again if the guidance revision changes. For a module's reference research, use the approved source in the REA session and attach the exported evidence to the IA project. [Research a module](embedded-research.md#research-a-module)

## Inspect or change defaults

```sh
ia config --workspace "$PWD" --json
ia config --get IA_MCP_TOOL_CATALOG_PROFILE --json
ia config --set IA_MCP_TOOL_CATALOG_PROFILE=hot-cold --json
ia config --set IA_MCP_TOOL_CATALOG_PROFILE=hot-cold --apply --json
ia config --unset IA_MCP_TOOL_CATALOG_PROFILE --apply --json
```

Use `inspect_engineering_settings` for effective values and their origins. Environment variables take precedence over user defaults. IA stores these in `$IA_CONFIG_HOME/settings.json` or the ia subdirectory of the XDG configuration directory (normally `~/.config/ia`). Project settings remain workspace-specific. Review the preview before applying `update_engineering_settings`. IA backs up previous settings on change. Restart the MCP connection to load changed defaults.

## Select rows and retain a result

```sh
ia guided-workflows --filter-output workflows --columns workflow_id,description --format csv
ia guided-workflows --filter-output workflows --columns workflow_id,description --format tsv
ia guided-workflows --json --retain
ia retained-result "$ID" --offset 0 --limit 4096 --json
ia retained-result "$ID" --remove --json
```

Delimited output starts with a metadata comment. Select an array and name its columns. Retention is off by default. With `--retain`, stderr carries a receipt for the complete JSON result before filtering. It can include sensitive project content. Files up to 16 MiB each are stored under `$XDG_CACHE_HOME/ia/results` (normally `~/.cache/ia/results`). Use the returned `next_offset` for the next UTF-8 page. Remove saved results when finished.

## Recover invalid settings

`effective` and `origin` describe the active process. Compare `next_start` and `next_origin` to see what will load after restarting. If a damaged file prevents startup, run `ia config --recover --json`. Review the path, then run `ia config --recover --apply --json` to move the invalid file to an adjacent backup. Inspect it before restoring individual settings. Recovery refuses valid settings files.
