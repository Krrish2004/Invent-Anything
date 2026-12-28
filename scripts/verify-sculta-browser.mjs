import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const { chromium } = process.env.PLAYWRIGHT_MODULE
  ? await import(process.env.PLAYWRIGHT_MODULE)
  : createRequire(new URL("../research/package.json", import.meta.url))(
      "playwright-core",
    );

// Intercept the package's normal browser import and relative WASM fetch.
// Nothing listens on a port, and the browser cannot reach the network.
const origin = "https://sculta.invalid";
const fixtures = new Map([
  [origin + "/", { contentType: "text/html", body: "<!doctype html>" }],
  [
    origin + "/lib/edge.mjs",
    {
      contentType: "text/javascript",
      path: fileURLToPath(import.meta.resolve("sculta-3d/edge")),
    },
  ],
  [
    origin + "/wasm/sculta.wasm",
    {
      contentType: "application/wasm",
      path: fileURLToPath(import.meta.resolve("sculta-3d/wasm")),
    },
  ],
]);

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const page = await browser.newPage({
    offline: true,
    serviceWorkers: "block",
  });
  await page.route("**/*", (route) => {
    const fixture = fixtures.get(route.request().url());
    return fixture ? route.fulfill(fixture) : route.abort();
  });
  await page.goto(origin);
  const result = await page.evaluate(async () => {
    const { loadSculta } = await import("/lib/edge.mjs");
    const engine = await loadSculta();
    const session = engine.createSession();
    const evaluate = (code) =>
      session.eval(code, { dialect: "sculta-pipe", strict: true });
    const inspect = () => {
      const { volume, size, watertight } = session.inspect().parts.block;
      return { volume, size, watertight, revision: session.syncStatus().rev };
    };
    try {
      evaluate("block = box(2,3,4)");
      const original = inspect();
      session.tx("checkpoint", "original");
      evaluate("block = block | scale(2,1,1)");
      const edited = inspect();
      let rejection = null;
      try {
        evaluate(
          'block = block | scale(3,1,1)\nassert volume(block) < 50, "volume limit"',
        );
      } catch (error) {
        rejection = error.message;
      }
      const afterFailure = inspect();
      session.tx("rollback", "original");
      return { original, edited, rejection, afterFailure, restored: inspect() };
    } finally {
      session.free();
    }
  });
  const box = (width, revision) => ({
    volume: width * 3 * 4,
    size: [width, 3, 4],
    watertight: true,
    revision,
  });
  assert.deepEqual(result.original, box(2, 1));
  assert.deepEqual(result.edited, box(4, 2));
  assert.match(result.rejection, /volume limit.*144\.000/);
  assert.deepEqual(result.afterFailure, result.edited);
  assert.deepEqual(result.restored, box(2, 3));
  console.log(
    JSON.stringify({ ok: true, chromium: browser.version(), ...result }),
  );
} finally {
  await browser.close();
}
