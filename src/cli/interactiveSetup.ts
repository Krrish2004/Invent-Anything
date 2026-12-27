import { createInterface } from "node:readline";
import {
  lifecycleSetup,
  type Execute,
  type SetupOptions,
} from "../../scripts/lifecycle.mjs";

type SetupDependencies = {
  input: NodeJS.ReadableStream;
  output: Pick<NodeJS.WritableStream, "write">;
  setup?: typeof lifecycleSetup;
};

export const runSetup = async (
  options: SetupOptions & { interactive: boolean },
  execute: Execute,
  signal: AbortSignal,
  { input, output, setup = lifecycleSetup }: SetupDependencies = {
    input: process.stdin,
    output: process.stderr,
  },
): Promise<Record<string, unknown>> => {
  if (!options.interactive) return setup(options, execute);

  const preview = await setup({ ...options, apply: false }, execute);
  signal.throwIfAborted();
  output.write(
    `${JSON.stringify(preview, null, 2)}\nApply this setup? Type yes to continue, or press Enter to decline.\n`,
  );
  const answers = createInterface({ input, terminal: false, signal });
  try {
    for await (const answer of answers) {
      signal.throwIfAborted();
      if (answer.trim().toLowerCase() === "yes") {
        const clients = preview.clients.map(({ id }) => id).join(",");
        return setup(
          {
            ...options,
            hosts: "none",
            clients: clients || undefined,
            apply: true,
          },
          execute,
          preview,
        );
      }
      break;
    }
  } finally {
    answers.close();
  }
  signal.throwIfAborted();
  return { ...preview, mode: "declined" };
};
