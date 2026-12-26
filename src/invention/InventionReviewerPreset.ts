import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { ReviewerAnswerKind } from "../application/invention/InventionAgentRun.js";

/** `scripts/ia.mjs`, two directories above `src/invention/` or `dist/invention/`. */
const CLI_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "scripts",
  "ia.mjs",
);

/** The command line (no shell) that runs the read-only reviewer preset for one answer kind; the brief path is appended to it. */
export const presetReviewerCommand = (
  preset: "claude",
  model: string,
  options: {
    readonly answer: ReviewerAnswerKind;
    readonly maxRunUsd?: number;
  },
): string[] => [
  process.execPath,
  CLI_PATH,
  "invention-reviewer",
  preset,
  "--model",
  model,
  "--answer",
  options.answer,
  ...(options.maxRunUsd === undefined
    ? []
    : ["--max-budget-usd", String(options.maxRunUsd)]),
];
