import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { toolBenchmarkReportSchema } from "../domain/invention/toolBenchmark.js";
import {
  benchmarkTool,
  checkReference,
  runReference,
} from "./ToolBenchmark.js";
import { compileRust } from "./ToolRuntime.js";

const sha256 = (value: string | Uint8Array): string =>
  createHash("sha256").update(value).digest("hex");

const fixture = async (name: string, source: string, directory?: string) => {
  const workspace =
    directory ?? (await createTestTempDirectory("ia-tool-benchmark-"));
  const path = join(workspace, `${name}.mjs`);
  await writeFile(path, source);
  return { path, language: "javascript" as const, sha256: sha256(source) };
};

const rustAvailable =
  spawnSync("rustc", ["--version"], { stdio: "ignore", timeout: 5_000 })
    .status === 0;
const gnuTimeAvailable =
  process.platform === "linux" &&
  /\bGNU [Tt]ime\b/u.test(
    spawnSync("/usr/bin/time", ["--version"], {
      encoding: "utf8",
      timeout: 5_000,
    }).stdout ?? "",
  );

describe("trusted tool benchmark", () => {
  it("records workload identities, equivalent JSON, cold timing and alternating repeats", async () => {
    const workspace = await createTestTempDirectory("ia-tool-benchmark-order-");
    const script = (marker: string, result: string) => `
      import { appendFileSync, readFileSync } from 'node:fs';
      const input = readFileSync(0, 'utf8');
      appendFileSync('order', '${marker}');
      console.log(JSON.stringify(${result}));
    `;
    const reference = await fixture(
      "reference",
      script("R", "{ input, ok: true }"),
      workspace,
    );
    const candidate = await fixture(
      "candidate",
      script("C", "{ ok: true, input }"),
      workspace,
    );
    const input = "é🦀";
    const { cases, report } = await benchmarkTool(
      reference,
      candidate,
      [input, ""],
      2,
    );
    expect(cases).toEqual([
      { input, expected: { input, ok: true } },
      { input: "", expected: { input: "", ok: true } },
    ]);
    expect(await readFile(join(workspace, "order"), "utf8")).toBe(
      ["RCCR", "CRRC", "RCCR", ...(gnuTimeAvailable ? ["RC"] : [])].join(""),
    );
    expect(toolBenchmarkReportSchema.parse(report)).toEqual(report);
    expect(report).toMatchObject({
      reference_sha256: reference.sha256,
      candidate_sha256: candidate.sha256,
      workloads: [
        { case_index: 1, input_bytes: 6, input_sha256: sha256(input) },
        { case_index: 2, input_bytes: 0, input_sha256: sha256("") },
      ],
      resources: {
        cpu_time_ms: null,
        peak_process_family_memory_bytes: null,
        unmeasured_reason: expect.any(String),
      },
    });
    expect(report.cold.reference_ms).toHaveLength(2);
    expect(report.cold.candidate_ms).toHaveLength(2);
    expect(report.warm.reference_ms).toHaveLength(4);
    expect(report.warm.candidate_ms).toHaveLength(4);
    if (gnuTimeAvailable) {
      for (const sample of [
        report.resources.reference,
        report.resources.candidate,
      ]) {
        expect(sample?.cpu_ms).toBeGreaterThanOrEqual(0);
        expect(sample?.max_rss_bytes).toBeGreaterThan(0);
      }
    } else {
      expect(report.resources).toMatchObject({
        reference: null,
        candidate: null,
      });
    }
    expect(report.speedup).toBe(
      report.warm.reference_median_ms / report.warm.candidate_median_ms,
    );
    expect(
      toolBenchmarkReportSchema.safeParse({
        ...report,
        resources: {
          cpu_time_ms: null,
          peak_process_family_memory_bytes: null,
          unmeasured_reason: "Original benchmark report.",
        },
      }).success,
    ).toBe(true);
  });

  it.runIf(rustAvailable)(
    "benchmarks a pinned native executable against JavaScript",
    async () => {
      const workspace = await createTestTempDirectory(
        "ia-tool-benchmark-native-",
      );
      const source = join(workspace, "reference.rs");
      const path = join(
        workspace,
        process.platform === "win32" ? "reference.exe" : "reference",
      );
      await writeFile(source, `fn main() { println!("true"); }`);
      await compileRust(source, path);
      const reference = {
        path,
        language: "rust" as const,
        sha256: sha256(await readFile(path)),
      };
      const candidate = await fixture("candidate", "console.log('true');");
      const { cases, report } = await benchmarkTool(
        reference,
        candidate,
        [""],
        1,
      );
      expect(cases).toEqual([{ input: "", expected: true }]);
      expect(report.reference_sha256).toBe(reference.sha256);
    },
  );
});

describe("separate resource pass", () => {
  it.runIf(gnuTimeAvailable)(
    "refuses resource samples whose JSON differs from the timed runs",
    async () => {
      const reference = await fixture("reference", "console.log('true');");
      const candidate = await fixture(
        "candidate",
        `
      import { appendFileSync, existsSync, readFileSync } from 'node:fs';
      const count = existsSync('runs') ? readFileSync('runs', 'utf8').length : 0;
      appendFileSync('runs', 'x');
      console.log(JSON.stringify(count < 2));
    `,
      );
      await expect(
        benchmarkTool(reference, candidate, [""], 1),
      ).rejects.toThrow(
        "candidate output mismatch on workload 1 during the resource pass",
      );
    },
  );
});

describe("benchmark refusals and reference checks", () => {
  it("rejects a bad reference pin before touching the candidate", async () => {
    const reference = await fixture("reference", "console.log('true');");
    await expect(
      benchmarkTool(
        { ...reference, sha256: "a".repeat(64) },
        { path: "missing.mjs", language: "javascript" },
        [""],
        1,
      ),
    ).rejects.toThrow("reference digest changed");
  });

  it("rejects a candidate that changes its own artifact during execution", async () => {
    const reference = await fixture("reference", "console.log('true');");
    const candidate = await fixture(
      "candidate",
      String.raw`
      import { appendFileSync } from 'node:fs';
      appendFileSync(import.meta.filename, '\n// changed');
      console.log('true');
    `,
    );
    await expect(benchmarkTool(reference, candidate, [""], 1)).rejects.toThrow(
      "candidate digest changed",
    );
  });

  it("checks a reference without running it and can then collect its output", async () => {
    const workspace = await createTestTempDirectory("ia-tool-reference-");
    const reference = await fixture(
      "reference",
      `
      import { writeFileSync } from 'node:fs';
      writeFileSync('ran', '');
      console.log('true');
    `,
      workspace,
    );
    await expect(checkReference(reference)).resolves.toBeUndefined();
    await expect(readFile(join(workspace, "ran"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(runReference(reference, "")).resolves.toBe(true);
    await expect(readFile(join(workspace, "ran"), "utf8")).resolves.toBe("");
  });

  it("identifies the repeat and workload when a candidate stops matching", async () => {
    const reference = await fixture("reference", "console.log('true');");
    const candidate = await fixture(
      "candidate",
      `
      import { existsSync, writeFileSync } from 'node:fs';
      console.log(JSON.stringify(!existsSync('ran')));
      writeFileSync('ran', '');
    `,
    );
    await expect(benchmarkTool(reference, candidate, [""], 1)).rejects.toThrow(
      "output mismatch on workload 1 at round 1",
    );
  });

  it("honors cancellation before opening artifacts", async () => {
    const missing = { path: "missing.mjs", language: "javascript" as const };
    const reason = new Error("cancel benchmark");
    await expect(
      benchmarkTool(
        { ...missing, sha256: "a".repeat(64) },
        missing,
        [""],
        1,
        AbortSignal.abort(reason),
      ),
    ).rejects.toBe(reason);
  });
});
