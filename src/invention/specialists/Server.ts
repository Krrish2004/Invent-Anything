import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Socket } from "node:net";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { SpecialistService } from "../../application/invention/SpecialistService.js";
import { Administration } from "./Administration.js";
import { frameLimit, requestCoordinator } from "./Client.js";
import { hex, privateCodec, privateFile, runtimeSchema } from "./Policy.js";
import { WorkerPool, type WorkerPort } from "./WorkerPool.js";

const frame = z.strictObject({
  id: z.uuid(),
  secret: hex,
  version: z.literal(1),
  name: z.string().max(60),
  input: z.unknown(),
  families: z.string().max(1024).optional(),
});
const privateDirectory = (path: string) => {
  mkdirSync(path, { mode: 0o700, recursive: true });
  const info = lstatSync(path);
  if (
    !info.isDirectory() ||
    realpathSync(path) !== path ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o077) !== 0
  )
    throw new Error(
      "Use a private canonical directory owned by the coordinator.",
    );
};
function stateRoot() {
  return resolve(
    process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"),
    "ia",
    "specialists",
    "v1",
  );
}
const keyMessage = "IA private specialist state v1";
function checkKey(db: DatabaseSync, codec: ReturnType<typeof privateCodec>) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS specialist_identity(singleton INTEGER PRIMARY KEY CHECK(singleton=1),sentinel TEXT NOT NULL) STRICT",
  );
  const existing = db.prepare("SELECT sentinel FROM specialist_identity").get();
  if (!existing)
    db.prepare("INSERT INTO specialist_identity VALUES(1,?)").run(
      codec.seal(keyMessage),
    );
  else if (codec.open(String(existing.sentinel)) !== keyMessage)
    throw new Error("Incorrect specialist key.");
}
const safeFailure = (error: unknown) => {
  if (error instanceof z.ZodError)
    return (
      "Invalid specialist request: " +
      error.issues
        .slice(0, 3)
        .map((i) => i.path.join(".") + " " + i.code)
        .join(", ")
    );
  if (error instanceof Error && !("code" in error))
    return error.message.slice(0, 512);
  return "The specialist operation failed. Check the private installation and inspect status before retrying.";
};
async function reply(
  socket: Socket,
  raw: string,
  admin: Administration,
  key: string,
  signal: AbortSignal,
) {
  let id = "";
  try {
    const request = frame.parse(JSON.parse(raw));
    id = request.id;
    const result =
      request.name === "admin"
        ? timingSafeEqual(Buffer.from(key), Buffer.from(request.secret))
          ? await admin.handle(request.input)
          : undefined
        : await admin.service.handle(
            request.secret,
            request.name,
            request.input,
            signal,
            request.families,
          );
    if (result === undefined)
      throw new Error("Administrative authority required.");
    const line = JSON.stringify({ id, result }) + "\n";
    if (Buffer.byteLength(line) > frameLimit)
      throw new Error("Result exceeds the frame limit.");
    socket.end(line);
  } catch (error) {
    if (!socket.destroyed)
      socket.end(JSON.stringify({ id, error: safeFailure(error) }) + "\n");
  }
}
function accept(socket: Socket, admin: Administration, key: string) {
  const controller = new AbortController();
  let data = "",
    sent = false;
  socket.on("error", () => socket.destroy());
  socket.once("close", () => controller.abort());
  socket.setTimeout(15000, () => socket.destroy());
  socket.setEncoding("utf8");
  socket.on("data", (part: string) => {
    if (sent) {
      socket.destroy();
      return;
    }
    data += part;
    if (Buffer.byteLength(data) > frameLimit) {
      socket.destroy();
      return;
    }
    if (!data.includes("\n")) return;
    sent = true;
    socket.setTimeout(0);
    void reply(socket, data, admin, key, controller.signal);
  });
}
export async function serve(root: string, key: Buffer, port: WorkerPort) {
  if (process.platform !== "linux")
    throw new Error("Specialist execution currently requires Linux.");
  privateDirectory(root);
  const endpoint = join(root, "ia.sock");
  if (Buffer.byteLength(endpoint) > 106)
    throw new Error("Use a shorter XDG_STATE_HOME for the specialist socket.");
  privateDirectory(join(root, "adapters"));
  privateDirectory(join(root, "sessions"));
  const lock = new DatabaseSync(join(root, "owner.sqlite"));
  const codec = privateCodec(key);
  let db: DatabaseSync | undefined, service: SpecialistService | undefined;
  const token = randomBytes(32).toString("hex"),
    adminFile = join(root, "operator.json");
  const connections = new Set<Socket>();
  const listener = createServer();
  let timer: NodeJS.Timeout | undefined;
  let closing = false;
  const close = (): void | Promise<void> => {
    if (closing) return;
    closing = true;
    if (timer) clearInterval(timer);
    listener.close();
    for (const socket of connections) socket.destroy();
    service?.close();
    const release = () => {
      db?.close();
      lock.close();
    };
    if (port.exited) return port.exited().then(release);
    release();
  };
  try {
    lock.exec(
      "BEGIN EXCLUSIVE; CREATE TABLE IF NOT EXISTS coordinator(pid INTEGER)",
    );
    if (existsSync(endpoint)) {
      if (!lstatSync(endpoint).isSocket())
        throw new Error("Unexpected non-socket at coordinator path.");
      unlinkSync(endpoint);
    }
    db = new DatabaseSync(join(root, "state.sqlite"));
    checkKey(db, codec);
    service = new SpecialistService(db, codec, port);
    const admin = new Administration(service, root);
    admin.maintain();
    listener.on("connection", (socket) => {
      connections.add(socket);
      socket.once("close", () => connections.delete(socket));
      accept(socket, admin, token);
    });
    listener.maxConnections = 32;
    await new Promise<void>((ok, fail) => {
      listener.once("error", fail);
      listener.listen(endpoint, () => {
        listener.off("error", fail);
        ok();
      });
    });
    chmodSync(endpoint, 0o600);
    if (existsSync(adminFile)) unlinkSync(adminFile);
    writeFileSync(
      adminFile,
      JSON.stringify({ socket: endpoint, secret: token }),
      { mode: 0o600, flag: "wx" },
    );
    let maintenance = 0;
    timer = setInterval(() => {
      try {
        if (++maintenance % 6 === 0) {
          admin.maintain();
          void admin.service.runtime
            .recoverStages()
            .catch(() => process.stderr.write("Specialist cleanup pending.\n"));
        }
        void admin.service.runtime
          .idle()
          .catch(() =>
            process.stderr.write(
              "Specialist training deferred. Inspect registration status.\n",
            ),
          );
      } catch {
        process.stderr.write(
          "Specialist maintenance failed. Stopping the coordinator.\n",
        );
        close();
      }
    }, 5000);
    return { close, adminFile, service };
  } catch (e) {
    close();
    throw e;
  }
}
export async function runSpecialistAdmin(args: string[]) {
  const usage =
    "Usage: ia specialist-serve /absolute/runtime.json | ia specialist-admin /absolute/request.json [--apply PLAN_DIGEST]";
  if (args.length === 2 && ["-h", "--help"].includes(args[1]!)) {
    process.stdout.write(usage + "\n");
    return;
  }
  if (
    args.length !== 2 &&
    !(
      args[0] === "specialist-admin" &&
      args.length === 4 &&
      args[2] === "--apply"
    )
  )
    throw new Error(usage);
  const root = stateRoot();
  const input: unknown = JSON.parse(privateFile(args[1]!).toString());
  if (args[0] === "specialist-admin") {
    const response = await requestCoordinator(
      join(root, "operator.json"),
      "admin",
      { request: input, approval: args[3] },
      new AbortController().signal,
    );
    process.stdout.write(JSON.stringify(response) + "\n");
    return;
  }
  const config = runtimeSchema.parse(input);
  process.umask(0o077);
  const host = await serve(
    root,
    privateFile(config.key_file),
    new WorkerPool(config, join(root, "adapters")),
  );
  process.stdout.write(JSON.stringify({ ready: true, root }) + "\n");
  const shutdown = () => {
    process.off("SIGINT", shutdown);
    process.off("SIGTERM", shutdown);
    host.close();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
