import { z } from "zod";

/** A node's own test command: the executable first, no shell, replacing the workspace runner. */
export const inventionTestCommandSchema = z
  .array(z.string().max(4096).regex(/\S/u, "must contain non-whitespace text"))
  .min(1)
  .max(64);
