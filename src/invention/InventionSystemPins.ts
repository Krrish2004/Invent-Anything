import { realpath } from "node:fs/promises";
import { resolve } from "node:path";

import type {
  InventionNoPin,
  InventionPin,
} from "../domain/invention/inventionExisting.js";
import type { InventionExistingSource } from "../domain/invention/inventionExistingSource.js";
import { isPathWithinRoot } from "../domain/localPath.js";
import { isPlainName, runProgram, sha256 } from "./InventionPinSupport.js";

type Found = InventionPin | InventionNoPin;
type Source<K extends InventionExistingSource["kind"]> = Extract<
  InventionExistingSource,
  { kind: K }
>;

const TIMEOUT_MS = 10_000;

/** apt or dnf: the installed version of the package must equal the source version. */
export const systemPackagePin = async (
  source: Source<"package">,
): Promise<Found> => {
  const apt = source.ecosystem === "apt";
  const program = apt ? "dpkg-query" : "rpm";
  if (!isPlainName(source.name))
    return { detail: `${source.name} is not a usable package name` };
  const args = apt
    ? ["-W", "-f", "${Version}", source.name]
    : ["-q", "--qf", "%{VERSION}-%{RELEASE}", source.name];
  const result = await runProgram(program, args, { timeoutMs: TIMEOUT_MS });
  if (result.kind === "missing") return { detail: `${program} not found` };
  if (result.kind === "failed")
    return {
      detail: `${source.name} is not installed (${program} ${result.why})`,
    };
  if (result.output !== source.version)
    return {
      detail: `${program} reports ${source.name} ${result.output}, not ${source.version}`,
    };
  return {
    digest: sha256(`${source.ecosystem}:${source.name}@${result.output}`),
    detail: `${source.ecosystem} has ${source.name} ${result.output} installed`,
  };
};

const checkoutDir = async (
  workspace: string,
  path: string | undefined,
): Promise<string | InventionNoPin> => {
  try {
    const root = await realpath(workspace);
    const dir = await realpath(resolve(root, path ?? "."));
    return isPathWithinRoot(root, dir)
      ? dir
      : { detail: `git path "${path}" resolves outside the workspace` };
  } catch {
    return {
      detail: `git path "${path ?? "."}" does not exist in the workspace`,
    };
  }
};

/** git: HEAD of the checkout at `path` (default the workspace) must equal `rev`. */
export const gitPin = async (
  workspace: string,
  source: Source<"git">,
): Promise<Found> => {
  const dir = await checkoutDir(workspace, source.path);
  if (typeof dir !== "string") return dir;
  const head = await runProgram("git", ["rev-parse", "HEAD"], {
    cwd: dir,
    timeoutMs: TIMEOUT_MS,
  });
  if (head.kind === "missing") return { detail: "git not found" };
  if (head.kind === "failed")
    return {
      detail: `${dir} is not a git checkout: ${head.output || head.why}`,
    };
  if (source.path !== undefined) {
    const top = await runProgram("git", ["rev-parse", "--show-toplevel"], {
      cwd: dir,
      timeoutMs: TIMEOUT_MS,
    });
    if (top.kind !== "ran" || (await realpath(top.output)) !== dir)
      return {
        detail: `${source.path} is not the root of its own git checkout`,
      };
  }
  if (head.output !== source.rev)
    return { detail: `HEAD is ${head.output}, not ${source.rev}` };
  return {
    digest: sha256(`git:${source.rev}`),
    detail: `git HEAD is ${source.rev}`,
  };
};

/** tool: the version command's output must contain `version`. */
export const toolPin = async (source: Source<"tool">): Promise<Found> => {
  const [program, ...args] = source.version_command;
  const result = await runProgram(program!, args, { timeoutMs: TIMEOUT_MS });
  if (result.kind === "missing") return { detail: `${program} not found` };
  if (result.kind === "failed")
    return {
      detail: `${source.version_command.join(" ")} ${result.why}: ${result.output.slice(0, 200)}`,
    };
  if (!result.output.includes(source.version))
    return {
      detail: `${source.version_command.join(" ")} printed "${result.output.slice(0, 200)}", which lacks ${source.version}`,
    };
  return {
    digest: sha256(`tool:${source.name}:${result.output}`),
    detail: `${source.name} reports ${source.version}`,
  };
};

/** image: the local image id (docker, else podman) must equal `digest`. */
export const imagePin = async (source: Source<"image">): Promise<Found> => {
  if (!isPlainName(source.ref))
    return { detail: `${source.ref} is not a usable image reference` };
  const notes: string[] = [];
  for (const engine of ["docker", "podman"]) {
    const result = await runProgram(
      engine,
      ["image", "inspect", "--format", "{{.Id}}", source.ref],
      { timeoutMs: TIMEOUT_MS },
    );
    if (result.kind === "missing") {
      notes.push(`${engine} not found`);
      continue;
    }
    if (result.kind === "failed") {
      notes.push(`${engine} ${result.why}: ${result.output.slice(0, 200)}`);
      continue;
    }
    const id = result.output.startsWith("sha256:")
      ? result.output
      : `sha256:${result.output}`;
    if (id !== source.digest)
      return {
        detail: `${engine} has ${source.ref} as ${id}, not ${source.digest}`,
      };
    return {
      digest: sha256(`image:${id}`),
      detail: `${engine} has ${source.ref} as ${id}`,
    };
  }
  return { detail: `image ${source.ref} not inspectable: ${notes.join("; ")}` };
};
