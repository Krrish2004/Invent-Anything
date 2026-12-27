export type Execute = (
  command: string,
  args: readonly string[],
  timeout: number,
) => Promise<string>;

export type SetupOptions = {
  hosts: "auto" | "both" | "codex" | "claude" | "cursor" | "none";
  clients?: string | undefined;
  apply: boolean;
  local: boolean;
  noPath: boolean;
};

type UpdateOptions = {
  apply: boolean;
  rollback?: string | undefined;
  version?: string | undefined;
  archive?: string | undefined;
};

export function executable(
  name: string,
  environment: NodeJS.ProcessEnv,
  cwd?: string,
): Promise<string | null>;

type SetupResult = Record<string, unknown> & {
  clients: readonly { id: string }[];
};

export function lifecycleSetup(
  options: SetupOptions,
  execute: Execute,
  approvedPlan?: SetupResult,
): Promise<SetupResult>;

export function lifecycleProviders(): Promise<Record<string, unknown>>;

export function lifecycleCapabilities(): Record<string, unknown>;

export function lifecycleDoctor(
  execute: Execute,
  options: { checkMcp: boolean },
): Promise<Record<string, unknown> & { healthy: boolean }>;

export function lifecycleUpdate(
  options: UpdateOptions,
  execute: Execute,
): Promise<Record<string, unknown>>;

export function lifecycleUninstall(
  options: { apply: boolean },
  execute: Execute,
): Promise<Record<string, unknown>>;
