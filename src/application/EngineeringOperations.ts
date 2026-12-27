import { specialistOperations } from "./SpecialistOperations.js";
import { z } from "zod";
import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../domain/analysisErrorCore.js";
import { jsonValueSchema } from "../domain/jsonValue.js";
import { err, ok } from "../domain/result.js";
import { guidanceOperations } from "./EngineeringGuidance.js";
import { settingsOperations } from "../config/engineeringSettings.js";
import { projectOperations } from "./projectOperations.js";

export interface EngineeringOperation {
  readonly name: string;
  readonly inputSchema: z.ZodObject;
  readonly description: string;
  readonly readOnly: boolean;
  readonly run: (
    input: unknown,
    signal: AbortSignal,
  ) => Promise<Record<string, unknown>>;
}

export const engineeringOperations: readonly EngineeringOperation[] = [
  ...Object.values(guidanceOperations),
  ...Object.values(settingsOperations),
  ...projectOperations,
  ...specialistOperations,
];

export async function executeEngineering(
  operation: EngineeringOperation,
  input: unknown,
  signal: AbortSignal,
) {
  try {
    signal.throwIfAborted();
    const result = await operation.run(input, signal);
    return ok(jsonValueSchema.parse(result));
  } catch (cause) {
    if (signal.aborted)
      return err(new AnalysisCancelledError(operation.name, { cause }));
    if (cause instanceof AnalysisInputError) return err(cause);
    const userMessage =
      cause instanceof z.ZodError
        ? cause.issues
            .slice(0, 5)
            .map((issue) => issue.path.join(".") + " " + issue.message)
            .join(", ")
        : cause instanceof Error
          ? cause.message
          : "Engineering operation failed.";
    return err(new AnalysisInputError(operation.name, { cause, userMessage }));
  }
}
