# Portable IA coverage check

This standalone Rust program and its offline browser build run the coverage step of the [software recipes](../../docs/guides/invention/software-recipes.md). They trust the supplied snapshot. Use IA itself to validate live evidence, replay a review or check build and question status.

## Build and run

Run the following from `native/coverage` with stable Rust (edition 2024), rustup and the Node.js version in the repository's `.nvmrc`. The first two commands prepare the toolchain and dependency cache. Subsequent builds can run offline.

```sh
rustup target add wasm32-unknown-unknown
cargo fetch --locked
cargo test --offline --locked
cargo build --offline --locked --release
cargo build --offline --locked --release --target wasm32-unknown-unknown --lib
node browser.mjs
node verify.mjs
```

Copy `target/coverage.html` to a machine with a WebAssembly browser and open it directly. The page includes the module and needs no server or network. Paste a JSON report into the text box and select **Check coverage**.

For native use, build on the destination platform and run `target/release/ia-coverage` (Windows adds `.exe`). The executable reads one UTF-8 JSON report from standard input. For example, in a POSIX shell:

```sh
ia evaluate-requirement-coverage request.json --json > coverage.json
target/release/ia-coverage < coverage.json
```

A pass prints `{"passed":true,"reason":"passed"}` and exits 0. Incomplete coverage exits 1 with reason `incomplete`. Invalid input exits 2 with reason `invalid`. Both failures return `passed: false`. Preserve the IA command's own exit status when using extra review steps.

## Input and verification

Use the direct result of `evaluate_requirement_coverage` or an extract containing `requirement_version`, `total` and `counts`. The report limit is 8 MiB. If needed, reduce the requested page size. The producer computes counts over the full matrix before pagination. The checker ignores the page and all other fields.

A matrix needs a positive safe integer version and 1–2048 requirements. Use integer JSON literals for version, total and counts. Known status counts must be nonnegative and sum to the total. Unknown statuses fail validation. A passing report includes at least one `real_pass_recorded` and allows only `excluded` and `approved_change` for the remaining rows. An absent matrix with a null version and zero total is incomplete.

[Hand-authored cases](cases.json) specify expected outcomes independently of the implementation. `node verify.mjs` compares the native process and WebAssembly module with those expectations and a truncated report. To exercise the built page too, set `PLAYWRIGHT_MODULE` to the file URL of an installed Playwright `index.mjs`, or to `playwright` if locally resolvable. Set `CHROMIUM` to an installed Chromium executable if using a custom path. Run `node verify.mjs` again. It opens the local file in an offline browser context and submits each case through the form.

Qualification on Linux x86-64 used Rust 1.97.1, Node.js 24.22.1 and headless Chromium 159.0.8154.6. Native macOS and Windows builds and other browser engines remain unverified.
