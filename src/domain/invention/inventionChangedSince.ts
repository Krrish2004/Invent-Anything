import { z } from "zod";

/** Characters of a git ref IA accepts: no leading dash, whitespace, control or shell characters. */
export const GIT_REF_PATTERN = /^[A-Za-z0-9._/@{}~^][A-Za-z0-9._/@{}~^-]*$/u;

/** The git ref that selects leaves whose files changed since it. */
export const changedSinceSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(GIT_REF_PATTERN, "Must be a git ref: no leading dash, no whitespace.")
  .exactOptional()
  .describe(
    'A git ref such as "HEAD~3" or a commit hash; selects the leaves whose build or test files differ from it in the working tree, uncommitted and untracked files included. Combines with node_ids as a union.',
  );
