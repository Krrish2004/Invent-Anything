# IA MCP discovery and project resources

IA advertises its complete tool catalog by default. A client can keep using that catalog without refreshing after discovery. The MCP server also sends a short engineering guide during initialization and lists the available guided workflows as prompts.

## Optional session controls

With the full catalog and all families enabled, a standard session lists 47 built-ins. Starting IA with `IA_SPECIALIST_SESSION_FILE` adds five engineering controls, bringing the count to 52 before locally published tools. These controls require a live coordinator and a valid session to perform work. Finding a tool in the catalog grants no permission to use it. If you filter families, include both `engineering` and the family of the enrolled tool. See [how to connect the supervising session](specialists.md#connect-the-supervising-session).

With `hot-cold`, activate the control by name using `discover_tools` and refresh `tools/list`. Running `ia mcp doctor --json` with the session variable set checks catalog exposure. Confirm an active binding separately by requesting `specialist_status` for a known assignment in that session.

## Progressive tool discovery

![Estimated context for a guidance lookup with the full and progressive tool catalogs](../../media/discovery.png)

The [benchmark](../../development/engineering-status.md#guidance-lookup-benchmark) includes the cost of activating a tool and refreshing the catalog. Use the full profile if the client caches its initial tool list for the whole session.

Set `IA_MCP_TOOL_CATALOG_PROFILE=hot-cold` in the environment that starts IA to use a smaller initial catalog. Initial tools may include `start_invention`, `inspect_invention`, `guided_workflows`, `tool_creator` and `search_guidance`, depending on selected families. `discover_tools` is always available in this profile. Use it to find an installed tool by keywords or activate it by exact name.

```json
{ "query": "requirements evidence", "limit": 3, "offset": 0 }
```

```json
{ "names": ["verify_invention", "ia_mesh_bounds"] }
```

Read `next_offset` to continue a search. An offset of zero starts the current query from the beginning. A page activates only the tools it returns, provided its response fits the configured budget. After activation, refresh `tools/list` and use the original name and schemas to invoke each tool. The server emits the MCP tool list changed notification. Use the full profile if your client cannot refresh. A Tool Creator tool published through the current connection is available immediately. On reconnection it follows the selected startup profile.

Set `IA_MCP_TOOL_FAMILIES` to a comma-separated subset of `invention`, `workflows`, `tool-creator`, `references` and `engineering`. The `tool-creator` family includes installed Tool Creator tools. Excluded tools are unavailable to discovery and invocation. Workflow prompts requiring an excluded tool are omitted. Optional prompt steps use the available references.

Both profiles support cursors on `tools/list`, after the configured input and output schema presentations are applied. `IA_MCP_TOOLS_LIST_PAGE_BYTES` defaults to 524288 bytes and accepts 1024 through 8388608. Follow `nextCursor` until it is absent. Restart at the first page if the visible catalog changes while paging. If an individual tool definition exceeds the page budget, raise the limit or use compact schemas before reconnecting.

## Project resources

Use `resources/templates/list` to find the seven read-only templates. Fill `workspace` with the percent-encoded absolute local workspace and `revision` with its exact current IA ledger revision.

| URI template                                     | Data                                                                        |
| ------------------------------------------------ | --------------------------------------------------------------------------- |
| `ia://project/architecture{?workspace,revision}` | Architecture projection                                                     |
| `ia://project/requirements{?workspace,revision}` | Saved requirement matrix and record revision                                |
| `ia://project/progress{?workspace,revision}`     | Ledger progress, verdict and next action                                    |
| `ia://node/{id}{?workspace,revision}`            | One invention node                                                          |
| `ia://evidence/{id}{?workspace,revision}`        | Authenticated attached REA Evidence and source associations                 |
| `ia://tools/{id}{?workspace,revision}`           | Qualification record for a declared Tool Creator tool                       |
| `ia://verification/latest{?workspace,revision}`  | Latest saved checkpoint matching the ledger revision and requirement matrix |

For example, `ia://node/1?workspace=%2Fprojects%2Fmesh&revision=4` reads the root of the selected workspace at revision 4. A stale revision produces an error. Use `inspect_invention` to obtain the current revision. A missing requirement matrix or matching checkpoint is returned as `null`. Resource reads do not run verification commands. Use the project bundle operations to access archived engineering data.

Native MCP prompts can complete node IDs, attached evidence IDs, declared tools and paths recorded in builds. Supply the absolute `workspace` in the completion request's argument context. Completing an artifact path does not read the artifact. Completion choices provide context and confer no execution authority.

## Startup diagnostics

Run `ia mcp doctor --json` to launch the packaged stdio entry point and check initialization, its first tool catalog, prompts and resource templates. The hot-cold probe also activates and refreshes one eligible cold tool. The report includes measured phase durations and the effective budgets.

| Setting                          | Default  |
| -------------------------------- | -------- |
| `IA_MCP_INITIALIZE_BUDGET_MS`    | 15000 ms |
| `IA_MCP_TOOLS_LIST_BUDGET_MS`    | 5000 ms  |
| `IA_MCP_FIRST_CATALOG_BUDGET_MS` | 20000 ms |
| `IA_MCP_DOCTOR_DEADLINE_MS`      | 30000 ms |

The first-catalog timing includes initialize and the initial tool listing. These deadlines apply to the diagnostic client probe. Other MCP clients use their own request deadlines.
