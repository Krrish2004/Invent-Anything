import type { Logger } from "pino";

import { registerInventionAgentCommands } from "./inventionAgentCommands.js";
import { registerInventionBisectCommand } from "./inventionBisectCommand.js";
import { registerInventionBootCommand } from "./inventionBootCommand.js";
import { registerInventionBuilderCommand } from "./inventionBuilderCommand.js";
import { registerInventionCommands } from "./inventionCommands.js";
import { registerInventionDiffCommand } from "./inventionDiffCommand.js";
import { registerInventionExpectCommand } from "./inventionExpectCommand.js";
import { registerInventionFrameCommand } from "./inventionFrameCommand.js";
import { registerInventionFuzzCommand } from "./inventionFuzzCommand.js";
import { registerInventionImageCommand } from "./inventionImageCommand.js";
import { registerInventionInventCommand } from "./inventionInventCommand.js";
import { registerInventionMaintenanceCommands } from "./inventionMaintenanceCommands.js";
import { registerInventionPlannerCommand } from "./inventionPlannerCommand.js";
import { registerInventionRegmapCommand } from "./inventionRegmapCommand.js";
import { registerInventionReviewerCommand } from "./inventionReviewerCommand.js";
import { registerInventionTraceCommand } from "./inventionTraceCommand.js";
import { registerInventionWatchCommand } from "./inventionWatchCommand.js";
import type { CliInstance } from "./types.js";

export const registerInventionCommandFamily = (
  cli: CliInstance,
  logger: Logger,
): void => {
  registerInventionCommands(cli, logger);
  registerInventionAgentCommands(cli, logger);
  registerInventionMaintenanceCommands(cli, logger);
  registerInventionWatchCommand(cli, logger);
  registerInventionExpectCommand(cli, logger);
  registerInventionBuilderCommand(cli, logger);
  registerInventionPlannerCommand(cli, logger);
  registerInventionReviewerCommand(cli, logger);
  registerInventionDiffCommand(cli, logger);
  registerInventionImageCommand(cli, logger);
  registerInventionBisectCommand(cli, logger);
  registerInventionFrameCommand(cli, logger);
  registerInventionTraceCommand(cli, logger);
  registerInventionRegmapCommand(cli, logger);
  registerInventionBootCommand(cli, logger);
  registerInventionFuzzCommand(cli, logger);
  registerInventionInventCommand(cli, logger);
};
