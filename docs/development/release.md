# Local release qualification

The IA 1.2.0 candidate packages the engineering CLI and MCP server, embedded REA runtime, Sculta launcher, setup tools, plugins, skill, guides and notices. Qualify the candidate from a clean checkout. The package is private. Publishing and tagging require separate authorization.

## Prepare the candidate

Use the Node and npm versions declared in `.nvmrc` and `package.json`. For a new release, align the version in the package, lockfile, `server.json`, three plugin manifests and Invent Anything skill frontmatter. Regenerate the runtime constants before running the checks.

```sh
npm run metadata:generate
npm ci
npm run metadata:check
npm run docs:check
npm run verify:dependencies
npm run check:fast
npm test
```

`npm test` builds both runtimes before running the IA suite. The package allowlist in `package.json` defines archive contents. A Windows x64 candidate with the native addon needs a target-built addon and a verified artifact manifest. [Contributing](../../CONTRIBUTING.md)

## Inspect and start the tarball

```sh
npm run verify:package
npm run verify:package:smoke
```

`verify:package` checks the packing inventory, including required files, relative links in IA Markdown, orphaned compiled outputs and the optional Windows addon pair. `verify:package:smoke` creates a tarball, installs its production dependencies in a temporary prefix and allows the candidate's postinstall to prepare embedded REA. It checks both CLI aliases, guided workflow discovery, IA and REA MCP startup and catalog counts, and the pinned Sculta version. It also evaluates a watertight 2 × 3 × 4 box through the installed Sculta CLI and checks its volume and surface area. The smoke check uses the npm cache by default. Use `npm run verify:package:smoke -- --online` when the cache lacks required dependencies.

The generic smoke check discards its temporary tarball. To retain a local archive, run the following from the same fresh build after the smoke check passes.

```sh
mkdir -p .cache/release
npm pack --ignore-scripts --pack-destination .cache/release
```

Record the archive version, SHA-256 digest, packing inventory, source revision, build platform and Node and npm versions. Include the observed test, isolated installation and startup results. Separately record any platforms, real providers and autonomous delivery criteria still awaiting their own checks. Use the engineering harness checks below for an IA and REA integration exercise. Package dependencies retain their own licenses. [Notices](../../THIRD_PARTY_NOTICES.md)

## Check the catalog and repeat builds

After compiling, run `npm run catalog:record` to retrieve the full MCP catalog through stdio. It checks every advertised input and output schema and the canonical error schema, then saves the result under `.cache/tool-catalog.json`. Use it when reviewing changes to tools, discovery or schema presentation.

`npm run build:cached` checks the current source, build settings, lockfile and compiled tree before reusing the previous successful build. A changed input or output triggers the regular build. Use one compilation process per checkout.

`npm run audit:duplicates` and `npm run audit:dead-code` are opt-in reports. Put jscpd and Knip on PATH to run them. Check every finding against public entries, dynamic registration and fixtures before removing code. A finding in either report does not change the package's build status.

## Produce a target-host archive

On Windows x64, build the native addon with `npm run build:windows-native` and run `npm run package:windows`. On a Termux host running the supported Node.js and npm versions, run `npm run package:termux`. Both commands require a fresh IA build, run the local install smoke and retain a platform-labeled npm archive and SHA-256 file under `.cache/release/`. The resulting archive is installed with npm on the target host and uses that host's Node.js runtime. Run and report qualification on the relevant platform before distributing it.

## Build the documentation site

Use MkDocs to generate static HTML from the checked-in documentation. Run `npm run docs:build` to write the site to `.cache/docs-site`. Review it with `mkdocs serve` before publishing through your chosen host.

## Exercise the engineering harness

With a fresh build, run these checks from the repository root.

| Command                          | Evidence produced                                                                                                                                                                                                 |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run fixture:project -- 512` | Writes a temporary synthetic SRS with 512 rows, builds a requirement ledger, exports an archive and checks a preview import. The result prints the workspace for inspection and cleanup.                          |
| `npm run test:mutations`         | Runs project record tests on a temporary source copy. Checks that removing revision validation, reversing a metric delta and skipping an archive integrity check each fail the expected test.                     |
| `npm run benchmark:catalog`      | Compares the same guidance query and section read with full and progressive discovery. Includes listing pages, activation, refresh and warm calls. Add `-- --warm-relist` for clients that refresh on every turn. |
| `npm run verify:research`        | Runs IA and embedded REA with scripted agent answers, real evidence export and Rust compilation.                                                                                                                  |
| `npm run verify:catalogs`        | Compares embedded and direct research catalogs, including cold activation and schema equality.                                                                                                                    |
| `npm run verify:sculta`          | Checks measured geometry, critique, rollback, undo and journal contents through the IA launcher.                                                                                                                  |
| `npm run verify:sculta:browser`  | Exercises the Sculta WASM engine in offline Chromium. Supply `CHROMIUM` for a custom browser path.                                                                                                                |

Use `npm run check:engineering` for the combined local CI gate. It runs static checks, the IA build and tests, catalog comparisons, the two-server research exercise, Sculta checks and the npm archive smoke installation. The browser check is separate for runners with Chromium. The research tree retains its own test projects and platform-specific checks.

Keep the benchmark JSON with the run conditions. Token counts are estimates. GNU time reports server CPU and peak RSS where available. These measurements exclude model inference and do not predict a whole project's cost.

## Rebuild the figures

Use a built source checkout with librsvg (including `rsvg-convert`), Inter and DejaVu Sans Mono installed. Run `bash docs/media/source/render.sh` from the repository root. The script uses the bundled `ia sculta` launcher to render eight models in strict mode and adds captions for the README and guides. It writes `hero.png`, `installation.png`, `workflow.png` and `discovery.png` under `docs/media/`.

The discovery figure shows the full and hot-cold catalog counts. IA starts with 6 tools out of 47 and REA starts with 5 out of 303. The Pulse media uses selected output from a real CLI run with a synthetic reference. To reproduce the stills, GIF and silent MP4, use Python 3.10 or later, FFmpeg with libx264, librsvg and the same fonts.

```sh
python3 -B docs/media/source/render-pulse.py
```

The script uses a temporary workspace and bundled `ia research` and `ia sculta` commands. It analyzes the sample, exercises the IA build and verification steps and abbreviates the evidence ID for display.
