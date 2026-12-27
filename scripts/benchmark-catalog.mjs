#!/usr/bin/env node

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { estimateTokenCount } from "tokenx";

const launcher = fileURLToPath(new URL("./ia.mjs", import.meta.url));
const query = "architecture first";
const profiles = ["full", "hot-cold"];
const rounds = Number(
  process.argv.find((arg) => arg.startsWith("--rounds="))?.slice(9) ?? 5,
);
const repeats = Number(
  process.argv.find((arg) => arg.startsWith("--warm="))?.slice(7) ?? 3,
);
const warmRelist = process.argv.includes("--warm-relist");
const time =
  process.platform === "linux" && existsSync("/usr/bin/time")
    ? "/usr/bin/time"
    : undefined;
assert.ok(
  Number.isInteger(rounds) && rounds >= 1 && rounds <= 20,
  "Use 1 to 20 rounds.",
);
assert.ok(
  Number.isInteger(repeats) && repeats >= 1 && repeats <= 10,
  "Use 1 to 10 warm repeats.",
);

class ObservedStdio extends StdioClientTransport {
  constructor(options, record) {
    super(options);
    this.record = record;
  }

  async start() {
    const receive = this.onmessage;
    this.onmessage = (message) => {
      this.record("received", message);
      receive?.(message);
    };
    await super.start();
  }

  send(message) {
    this.record("sent", message);
    return super.send(message);
  }
}

const quantile = (values, fraction) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * fraction)];
};
const median = (values) => quantile(values, 0.5);
const round = (value) => Math.round(value * 100) / 100;
const estimated = (payload) => estimateTokenCount(JSON.stringify(payload));

function measureTraffic(events, methods) {
  const counts = {};
  let wireBytes = 0,
    wireTokens = 0,
    context = 0;
  for (const { direction, message } of events) {
    const json = JSON.stringify(message);
    wireBytes += Buffer.byteLength(json) + 1;
    wireTokens += estimateTokenCount(json);
    if (direction === "sent" && message.method) {
      counts[message.method] = (counts[message.method] ?? 0) + 1;
      if (message.method === "tools/call") context += estimated(message.params);
    }
    const method = methods.get(message.id);
    if (direction !== "received" || message.result === undefined) continue;
    if (method === "initialize")
      context += estimateTokenCount(message.result.instructions ?? "");
    if (method === "tools/list") context += estimated(message.result.tools);
    if (method === "tools/call")
      context += estimated(
        message.result.structuredContent ?? message.result.content,
      );
  }
  return {
    requests: counts,
    wire_bytes: wireBytes,
    wire_tokens_estimate: wireTokens,
    context_tokens_estimate: context,
  };
}

async function readProcessUsage(path) {
  try {
    const [user, system, rss] = (await readFile(path, "utf8"))
      .trim()
      .split(/\s+/u)
      .map(Number);
    if ([user, system, rss].every(Number.isFinite))
      return {
        user_cpu_ms: user * 1000,
        system_cpu_ms: system * 1000,
        max_rss_kib: rss,
      };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return null;
}

function guidanceTask(client, during) {
  const listed = (cacheMode) => client.listTools(undefined, { cacheMode });
  const call = async (name, args) => {
    const response = await client.callTool({ name, arguments: args });
    if (response.isError)
      throw new Error(`${name}: ${JSON.stringify(response.content)}`);
    assert.ok(response.structuredContent, `No structured response for ${name}`);
    return response.structuredContent;
  };
  const discovery = async (name, names) => {
    const found = await during(name + ".discover", () =>
      call("discover_tools", { names }),
    );
    assert.deepEqual(
      found.tools.map((tool) => tool.name),
      names,
    );
    return during(name + ".refresh", () => listed("refresh"));
  };
  const task = async (name, initialListing) => {
    let listing = initialListing;
    if (!listing.tools.some((tool) => tool.name === "search_guidance"))
      listing = await discovery(name + ".search_tool", ["search_guidance"]);
    const search = await during(name + ".search", () =>
      call("search_guidance", { query, limit: 3 }),
    );
    const locator = search.sections[0]?.locator;
    assert.ok(locator, "Guidance query returned no section.");
    if (!listing.tools.some((tool) => tool.name === "read_guidance_section"))
      listing = await discovery(name + ".read_tool", ["read_guidance_section"]);
    const read = await during(name + ".read", () =>
      call("read_guidance_section", { locator, limit: 1 }),
    );
    return { result: { search, read }, listing };
  };
  return { listed, task };
}

function transportFor(profile, directory, useFile, record) {
  return new ObservedStdio(
    {
      command: time ?? process.execPath,
      args: time
        ? ["-f", "%U %S %M", "-o", useFile, process.execPath, launcher, "mcp"]
        : [launcher, "mcp"],
      env: {
        ...process.env,
        IA_TOOL_HOME: join(directory, "tools"),
        IA_MCP_TOOL_CATALOG_PROFILE: profile,
        IA_MCP_INPUT_SCHEMA_PROFILE: "compact",
        IA_MCP_OUTPUT_SCHEMA_PROFILE: "full",
      },
      stderr: "inherit",
    },
    record,
  );
}

async function runProfile(profile, directory) {
  await mkdir(directory, { mode: 0o700 });
  const useFile = join(directory, "time.txt");
  let phase = "unattributed";
  const wire = new Map();
  const methods = new Map();
  const timings = [];
  const record = (direction, message) => {
    if (direction === "sent" && message.id !== undefined)
      methods.set(message.id, message.method);
    const events = wire.get(phase) ?? [];
    events.push({ direction, message });
    wire.set(phase, events);
  };
  const transport = transportFor(profile, directory, useFile, record);
  const client = new Client({ name: "ia-catalog-benchmark", version: "1" });
  const during = async (name, action) => {
    phase = name;
    const started = performance.now();
    const result = await action();
    timings.push({ name, elapsed_ms: performance.now() - started });
    phase = "unattributed";
    return result;
  };
  const { listed, task } = guidanceTask(client, during);
  let original;
  let server;
  let instructions;
  try {
    await during("cold.initialize", () => client.connect(transport));
    server = client.getServerVersion();
    instructions = client.getInstructions() ?? "";
    const first = await during("cold.first_catalog", () => listed("refresh"));
    const coldTask = await task("cold", first);
    original = coldTask.result;
    for (let index = 0; index < repeats; index++) {
      const warm = `warm${index + 1}`;
      const listing = warmRelist
        ? await during(warm + ".catalog", () => listed("refresh"))
        : coldTask.listing;
      assert.deepEqual(
        (await task(warm, listing)).result,
        original,
        "Warm task changed result.",
      );
    }
  } finally {
    await during("close", () => client.close());
  }
  const phases = timings.map((timing) => ({
    ...timing,
    ...measureTraffic(wire.get(timing.name) ?? [], methods),
  }));
  const cold = phases.filter(({ name }) => name.startsWith("cold."));
  const warm = Array.from({ length: repeats }, (_, index) =>
    phases.filter(({ name }) => name.startsWith(`warm${index + 1}.`)),
  );
  const sum = (entries, field) =>
    entries.reduce((total, row) => total + row[field], 0);
  return {
    profile,
    server,
    instructions_bytes: Buffer.byteLength(instructions),
    instructions_tokens_estimate: estimateTokenCount(instructions),
    cold_ms: sum(cold, "elapsed_ms"),
    cold_wire_bytes: sum(cold, "wire_bytes"),
    cold_wire_tokens_estimate: sum(cold, "wire_tokens_estimate"),
    cold_context_tokens_estimate: sum(cold, "context_tokens_estimate"),
    warm_ms: median(warm.map((entries) => sum(entries, "elapsed_ms"))),
    warm_context_tokens_estimate: median(
      warm.map((entries) => sum(entries, "context_tokens_estimate")),
    ),
    warm_wire_tokens_estimate: median(
      warm.map((entries) => sum(entries, "wire_tokens_estimate")),
    ),
    initial_pages:
      cold.find(({ name }) => name === "cold.first_catalog").requests[
        "tools/list"
      ] ?? 0,
    discovery_calls: cold.filter(({ name }) => name.endsWith(".discover"))
      .length,
    refresh_pages: cold
      .filter(({ name }) => name.endsWith(".refresh"))
      .reduce((total, item) => total + (item.requests["tools/list"] ?? 0), 0),
    usage: time ? await readProcessUsage(useFile) : null,
    result: original,
    phases,
    unattributed: measureTraffic(wire.get("unattributed") ?? [], methods),
  };
}

const temporary = await mkdtemp(join(tmpdir(), "ia-catalog-benchmark-"));
const runs = [];
try {
  for (let index = 0; index < rounds; index++) {
    const order = index % 2 === 0 ? profiles : [...profiles].reverse();
    for (const profile of order) {
      const measured = await runProfile(
        profile,
        join(temporary, `${index}-${profile}`),
      );
      if (runs.length)
        assert.deepEqual(
          measured.result,
          runs[0].result,
          "Profiles did not deliver equivalent guidance.",
        );
      runs.push(measured);
    }
  }
  const summary = profiles.map((profile) => {
    const matching = runs.filter((run) => run.profile === profile);
    const used = matching.flatMap(({ usage }) =>
      usage === null ? [] : [usage],
    );
    const coldPhases = [
      ...new Set(
        matching.flatMap(({ phases }) =>
          phases
            .filter(({ name }) => name.startsWith("cold."))
            .map(({ name }) => name),
        ),
      ),
    ];
    const fields = [
      "instructions_bytes",
      "instructions_tokens_estimate",
      "cold_ms",
      "cold_wire_bytes",
      "cold_wire_tokens_estimate",
      "cold_context_tokens_estimate",
      "warm_ms",
      "warm_context_tokens_estimate",
      "warm_wire_tokens_estimate",
      "initial_pages",
      "discovery_calls",
      "refresh_pages",
    ];
    return {
      profile,
      ...Object.fromEntries(
        fields.map((field) => [
          field,
          round(median(matching.map((run) => run[field]))),
        ]),
      ),
      cold_ms_range: [
        round(Math.min(...matching.map(({ cold_ms }) => cold_ms))),
        round(Math.max(...matching.map(({ cold_ms }) => cold_ms))),
      ],
      cold_phases: Object.fromEntries(
        coldPhases.map((name) => {
          const samples = matching.flatMap(({ phases }) =>
            phases.filter((item) => item.name === name),
          );
          return [
            name.slice(5),
            {
              ms: round(median(samples.map(({ elapsed_ms }) => elapsed_ms))),
              context_tokens_estimate: median(
                samples.map(
                  ({ context_tokens_estimate }) => context_tokens_estimate,
                ),
              ),
            },
          ];
        }),
      ),
      process_usage: used.length
        ? {
            observations: used.length,
            median_cpu_ms: median(
              used.map(
                ({ user_cpu_ms, system_cpu_ms }) => user_cpu_ms + system_cpu_ms,
              ),
            ),
            median_max_rss_kib: median(
              used.map(({ max_rss_kib }) => max_rss_kib),
            ),
          }
        : null,
    };
  });
  const { read } = runs[0].result;
  console.log(
    JSON.stringify(
      {
        server: runs[0].server,
        runtime: process.version,
        rounds_per_profile: rounds,
        warm_repeats_per_process: repeats,
        query,
        measurement: {
          cold: "Fresh server and client, from initialization through section read. System caches stay warm.",
          warm: warmRelist
            ? "Same connection with a forced catalog refresh before each task."
            : "Same connection reusing the loaded catalog and issuing both guidance calls again.",
          wire: "Token estimates over serialized JSON-RPC messages in both directions.",
          context:
            "Token estimates over instructions, catalog entries, tool arguments and one structured copy of each result; no model was called.",
          process_usage:
            "GNU time wraps one server for one cold task and all its warm repeats. RSS is process peak, not aggregate process-family memory.",
        },
        result: {
          document: read.document,
          title: read.title,
          text_sha256: createHash("sha256").update(read.text).digest("hex"),
        },
        summary,
        ...(process.argv.includes("--details")
          ? { runs: runs.map((run) => ({ ...run, result: undefined })) }
          : {}),
      },
      null,
      2,
    ),
  );
} finally {
  await rm(temporary, { recursive: true, force: true });
}
