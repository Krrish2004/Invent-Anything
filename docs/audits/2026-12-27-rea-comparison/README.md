# IA and REA capability audit

This historical comparison predates the 1.1.0 changes. See the [implementation and verification matrix](../../development/engineering-status.md) for the current status of all ten areas.

**Snapshot of 27 December 2026.** IA has all 21 invention operations exposed by the local REA build. Both also provide `guided_workflows`. The published REA package separates invention from analysis. Its only default MCP tool name shared with IA is `guided_workflows`.

The largest engineering differences are in discovery, installation, evidence portability, verification records and release management. Keep REA as the analysis dependency. The coding host selects references, requests missing materials from the user, evaluates design fit and judges delivery against the original objective. The [product contract](../../specs/invention/autonomous-delivery/spec.md) governs that division of work.

## Read the complete snapshot

| Record                                   | Contents                                                                                                                                                                                  |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Interactive dashboard](index.html)      | Download or open locally in a browser. Search by name and filter by area, REA-only entries, shared features or IA release differences. The data is embedded for offline use.              |
| [Quick reference](quick-reference.md)    | All 287 default REA npm tool names absent from IA, grouped by family, all 230 unmatched CLI names, the six REA-only prompts and the other 38 client definitions                           |
| [Feature map](feature-map.csv)           | 27 comparisons with observed behavior and possible IA equivalents                                                                                                                         |
| [Inventory](inventory.csv)               | 4,696 rows comparing commands, arguments, MCP tools, top-level input fields, prompts, protocol capabilities, configuration identifiers, clients, integrations, dependencies and packaging |
| [Release scripts](release-scripts.csv)   | 272 distinct npm script names across IA source, local REA, public REA source and installed REA npm                                                                                        |
| [Repository paths](repository-paths.csv) | 13,850 distinct paths across the IA and local REA Git indexes and the public REA source tree. Only path names and presence are recorded.                                                  |
| [Candidate work](candidate-work.md)      | Proposed IA equivalents, ownership, priorities and checks for future decisions                                                                                                            |

## Compared builds

| Runtime                                                                                                           | MCP tools | Prompts | CLI commands | MCP completions | Resource templates             | Startup instructions | Setup client definitions |
| ----------------------------------------------------------------------------------------------------------------- | --------: | ------: | -----------: | --------------- | ------------------------------ | -------------------- | -----------------------: |
| [IA source 23.0.0](https://github.com/Krrish2004/Invent-Anything/commit/05c8d0290f22813b9e30c40d6db9fa133cf76449) |        25 |       9 |           39 | No              | None                           | No                   |                        2 |
| [IA npm 1.0.0](https://www.npmjs.com/package/ia-agents/v/1.0.0)                                                   |        22 |       1 |           36 | No              | None                           | No                   |                        0 |
| Local REA 6.9.0, base `70c730aed` with local changes                                                              |       276 |       7 |          231 | Yes             | None                           | Yes                  |                       29 |
| [REA npm 7.2.0](https://www.npmjs.com/package/rea-agents/v/7.2.0)                                                 |       288 |       6 |          231 | Yes             | `rea://evidence/{evidence_id}` | Yes                  |                       40 |

The [public REA tree](https://github.com/morluto/rea/tree/dee958a0aedd76b8329298da718dde1db6675d6c) declared version 7.1.0. It is a separate source snapshot used for paths and scripts. The local REA branch had uncommitted modifications. These versions are not interchangeable. For example, the local REA server also exposes `invent_anything`, and IA's `start_invention` accepts the additional `architecture_first` field.

IA source adds `guided_workflows`, `torrent_find`, `torrent_download` and eight prompts beyond IA npm 1.0.0. The shared prompt also accepts more context in IA source. See the [IA tool guide](../../guides/invention/tool-inventory.md) and [workflow guide](../../guides/invention/invent-anything.md#guided-workflows).

## Complete REA npm family totals

| Family             | Tools | Family         |   Tools |
| ------------------ | ----: | -------------- | ------: |
| Native             |    51 | Direct         |      43 |
| Application        |    36 | Artifact       |      34 |
| Session            |    25 | ADB            |      24 |
| Enhanced           |    16 | Browser        |      12 |
| Managed            |     9 | Frida          |       9 |
| Android            |     6 | Electron       |       6 |
| JEB                |     4 | UEFI           |       3 |
| APKTool            |     2 | Firmware       |       2 |
| Flutter            |     2 | Packet capture |       2 |
| JavaScript runtime |     2 | **Total**      | **288** |

## Method and limitations

- The audit initialized the four stdio servers, paged through tool discovery, listed native prompts and examined advertised capabilities, instructions and resource templates. Tool names exclude the conditional `discover_tools` entry. In the tested hot-cold profile both REA servers initially exposed five tools. IA source still exposed 25.
- CLI counts come from `--llms-full` checked against `--help`. Shell completions and the MCP integration are listed separately. A help flag can be present without a working implementation. For example, IA directs updates to its package manager. IA rejected the tested CSV and retention opt-out requests.
- Each inventory row compares an exact name or declaration. A dash means the entry was absent in that comparison. Required markers describe top-level MCP inputs. Nested alternatives, behavior and equivalent operations under different names require source review.
- Client counts reflect definitions or installer targets. Some REA clients need manual setup or a specific host platform. Config strings can come from inactive compiled modules. File inclusion rules do not prove what shipped.
- The path index compares names, not file contents. The local working tree can differ from the Git index. The deferred IA folder was excluded. Existing GitHub workflow names are included for comparison only. IA has no GitHub Actions workflows and Actions were disabled at the time of the audit.
- Discovery does not establish runtime behavior for every provider or prove project delivery. Keep the [verification checklist](../../specs/invention/autonomous-delivery/tasks.md) separate from this comparison.

For a refresh, capture each installed version and commit, repeat discovery in both catalog modes, compare CLI help and manifests, and collect the corresponding package declarations and file lists. Save a new dated snapshot so changes in upstream releases remain traceable.
