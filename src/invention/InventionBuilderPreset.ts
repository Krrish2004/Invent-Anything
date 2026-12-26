import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { InventionBuilderPreset } from "../application/invention/InventionBuilderPresetPorts.js";

/** `scripts/ia.mjs`, two directories above `src/invention/` or `dist/invention/`. */
const CLI_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "scripts",
  "ia.mjs",
);

/** The command line (no shell) that runs a builder preset; the brief path is appended to it. */
export const presetBuilderCommand = (
  preset: InventionBuilderPreset,
  model: string,
  maxRunUsd?: number,
): string[] => [
  process.execPath,
  CLI_PATH,
  "invention-builder",
  preset,
  "--model",
  model,
  ...(maxRunUsd === undefined ? [] : ["--max-budget-usd", String(maxRunUsd)]),
];

/** The command line (no shell) that runs the differential test runner; a test_command adds --subject, --oracle and --corpus. */
export const presetDiffCommand = (): string[] => [
  process.execPath,
  CLI_PATH,
  "invention-diff",
];

/** The command line (no shell) that runs a planner preset; the planning brief path is appended to it. */
export const presetPlannerCommand = (
  preset: InventionBuilderPreset,
  model: string,
  maxRunUsd?: number,
): string[] => [
  process.execPath,
  CLI_PATH,
  "invention-planner",
  preset,
  "--model",
  model,
  ...(maxRunUsd === undefined ? [] : ["--max-budget-usd", String(maxRunUsd)]),
];
