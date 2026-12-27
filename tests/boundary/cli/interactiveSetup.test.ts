import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";
import { runSetup } from "../../../src/cli/interactiveSetup.js";

const fixture = () => {
  const input = new PassThrough();
  const output = { write: vi.fn(() => true) };
  const execute = vi.fn(async () => "");
  const plan = {
    clients: [{ id: "codex" }],
    hosts: { configs: ["/fixture/config.toml"] },
  };
  const setup = vi.fn(
    async (
      { apply }: { apply: boolean; clients?: string | undefined },
      ..._context: unknown[]
    ) => ({
      ...plan,
      mode: apply ? "applied" : "preview",
    }),
  );
  const run = (interactive: boolean, apply = false) =>
    runSetup(
      { hosts: "codex", local: false, noPath: true, interactive, apply },
      execute,
      new AbortController().signal,
      { input, output, setup },
    );
  return { input, output, setup, run };
};

it("shows the selected plan and waits for a yes line before applying", async () => {
  const { input, output, setup, run } = fixture();
  const pending = run(true, true);
  await vi.waitFor(() =>
    expect(output.write).toHaveBeenCalledWith(
      expect.stringContaining("/fixture/config.toml"),
    ),
  );
  expect(setup.mock.calls.map(([options]) => options.apply)).toEqual([false]);
  input.end("yes\n");
  await expect(pending).resolves.toMatchObject({ mode: "applied" });
  expect(setup.mock.calls.map(([options]) => options.apply)).toEqual([
    false,
    true,
  ]);
  expect(setup.mock.calls[1]?.[0].clients).toBe("codex");
  expect(setup.mock.calls[1]?.[2]).toMatchObject({ mode: "preview" });
});

it.each(["no\n", "\n", ""])("declines on input %j", async (answer) => {
  const { input, setup, run } = fixture();
  input.end(answer);
  await expect(run(true)).resolves.toMatchObject({ mode: "declined" });
  expect(setup.mock.calls.map(([options]) => options.apply)).toEqual([false]);
});

it("keeps noninteractive preview and apply independent of stdin", async () => {
  const { input, output, run } = fixture();
  const reads = vi.spyOn(input, "on");
  await expect(run(false)).resolves.toMatchObject({ mode: "preview" });
  await expect(run(false, true)).resolves.toMatchObject({ mode: "applied" });
  expect(reads).not.toHaveBeenCalled();
  expect(output.write).not.toHaveBeenCalled();
});
