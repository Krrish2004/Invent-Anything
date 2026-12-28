import { readFileSync, writeFileSync } from "node:fs";

const wasm = readFileSync(
  new URL(
    "./target/wasm32-unknown-unknown/release/ia_coverage.wasm",
    import.meta.url,
  ),
);
const template = readFileSync(new URL("./index.html", import.meta.url), "utf8");
writeFileSync(
  new URL("./target/coverage.html", import.meta.url),
  template.replace("IA_WASM_BASE64", wasm.toString("base64")),
);
