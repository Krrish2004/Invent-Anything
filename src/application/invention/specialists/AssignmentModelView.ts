import type { AssignmentRecord } from "./AssignmentRecords.js";

type Open = (sealed: string) => unknown;

const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** Input shared by runtime inference and each supervised target. */
export const projectModelView = (
  row: AssignmentRecord,
  open?: Open,
): Record<string, unknown> => {
  const unseal = (value: string | null): unknown =>
    value === null ? undefined : open?.(value);
  const { checks: requiredChecks, ...assignment } = object(
    unseal(row.private_view),
  );
  const { outstanding: snapshotOutstanding, ...snapshot } = object(
    unseal(row.last_view),
  );
  const lastObservation = unseal(row.last_observation);
  const feedback = unseal(row.last_feedback);
  return {
    ...assignment,
    ...snapshot,
    ...(requiredChecks === undefined
      ? {}
      : { required_checks: requiredChecks }),
    ...(snapshotOutstanding === undefined
      ? {}
      : { observed_outstanding: snapshotOutstanding }),
    ...(lastObservation === undefined
      ? {}
      : { last_observation: lastObservation }),
    ...(feedback === undefined ? {} : { feedback }),
    requirements: row.requirements,
    outstanding: row.outstanding,
    allowed_operations: row.authority,
  };
};
