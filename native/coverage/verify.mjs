import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const native =
  fileURLToPath(new URL("./target/release/ia-coverage", import.meta.url)) +
  (process.platform === "win32" ? ".exe" : "");
const cases = JSON.parse(
  readFileSync(new URL("./cases.json", import.meta.url), "utf8"),
).map(({ name, input, expected }) => ({
  name,
  text: JSON.stringify(input),
  expected,
}));
cases.push({ name: "truncated", text: "{", expected: "invalid" });
const statuses = ["passed", "incomplete", "invalid"];
const binary = readFileSync(
  new URL(
    "./target/wasm32-unknown-unknown/release/ia_coverage.wasm",
    import.meta.url,
  ),
);
const wasm = new WebAssembly.Instance(new WebAssembly.Module(binary)).exports;
const address = wasm.buffer();
for (const { name, text, expected } of cases) {
  const result = spawnSync(native, [], { input: text, encoding: "utf8" });
  if (result.error) throw result.error;
  assert.equal(result.status, statuses.indexOf(expected), name);
  assert.deepEqual(
    JSON.parse(result.stdout),
    { passed: expected === "passed", reason: expected },
    name,
  );
  const bytes = new TextEncoder().encode(text);
  new Uint8Array(wasm.memory.buffer, address, wasm.capacity()).set(bytes);
  assert.equal(statuses[wasm.verdict(bytes.length)], expected, name);
}
assert.equal(wasm.verdict(wasm.capacity() + 1), 2);
console.log(`Native and WebAssembly passed ${cases.length} cases.`);

if (process.env.PLAYWRIGHT_MODULE) {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  });
  try {
    const page = await browser.newPage({ offline: true });
    await page.goto(new URL("./target/coverage.html", import.meta.url).href);
    for (const { name, text, expected } of cases) {
      await page.fill("textarea", text);
      await page.click("button");
      assert.match(
        await page.textContent("output"),
        new RegExp(`^${expected}\\b`, "i"),
        name,
      );
    }
    console.log(
      `Offline Chromium ${browser.version()} passed ${cases.length} cases.`,
    );
  } finally {
    await browser.close();
  }
}
