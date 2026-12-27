import { assignmentSchemas } from "./invention/specialists/AssignmentContracts.js";
import {
  callSpecialist,
  specialistEnabled,
} from "../invention/specialists/Client.js";
import type { EngineeringOperation } from "./EngineeringOperations.js";
const descriptions = {
  specialist_assign:
    "Assign a bounded task to the tool registration UUID attached to this authenticated host session. Preserve the objective, scope and requested checks.",
  specialist_step:
    "Advance a bound task using its current version and epoch. Record a teacher snapshot before the decision. Only a fresh dispatch_authorized receipt permits the host to perform an effect.",
  specialist_review:
    "Review the returned result digest in the original frontier session. Accept, block, cancel or identify the remaining requirements. After two corrections take over the partial task.",
  specialist_status:
    "Read a bound task's version, controller, remaining corrections, checked effects and next action. Inspect this before resuming.",
  specialist_cancel:
    "Fence this assignment. Retain outstanding effects until reconciled. Never retry a write on cancellation.",
} as const;
export const specialistOperations: readonly EngineeringOperation[] =
  specialistEnabled()
    ? Object.entries(assignmentSchemas).map(([name, inputSchema]) => ({
        name,
        inputSchema,
        description: descriptions[name as keyof typeof descriptions],
        readOnly: name === "specialist_status",
        run: (input, signal) =>
          callSpecialist(name, inputSchema.parse(input), signal),
      }))
    : [];
