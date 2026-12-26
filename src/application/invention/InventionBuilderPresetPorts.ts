/** A built-in builder a workspace may name in place of a command. */
export type InventionBuilderPreset = "claude";

/** A built-in planner a workspace may name in place of a command. */
export type InventionPlannerPreset = "claude";

/** Probe port that expands a builder or planner preset into the command that runs it. */
export interface InventionBuilderPresetPorts {
  /** The builder command for a preset and model; the brief path is appended to it. */
  readonly builderPreset?: (
    preset: InventionBuilderPreset,
    model: string,
    maxRunUsd?: number,
  ) => string[];
  /** The planner command for a preset and model; the brief path is appended to it. */
  readonly plannerPreset?: (
    preset: InventionPlannerPreset,
    model: string,
    maxRunUsd?: number,
  ) => string[];
  /** The command that runs the differential test runner (`ia invention-diff`) on this machine. */
  readonly diffCommand?: () => readonly string[];
}
