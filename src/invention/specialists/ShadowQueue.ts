import type { Packet } from "./WorkerPool.js";

// At most one worker frame of deferred input. The entry cap also bounds
// per-snapshot metadata when a burst contains unusually small observations.
const maxBytes = 16 * 1024 * 1024;
const maxViews = 512;
export type Snapshot = {
  tool: string;
  task: string;
  epoch: number;
  release: string;
  expires: number;
  bytes: Buffer;
};

export class ShadowQueue {
  private readonly pending = new Set<Snapshot>();
  private bytes = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly record: (tool: string, event: string) => void) {}

  get size() {
    return this.pending.size;
  }

  submit(meta: Omit<Snapshot, "bytes">, view: Packet) {
    this.expire();
    if (meta.expires <= Date.now())
      return this.record(meta.tool, "shadow_expired");
    const bytes = Buffer.from(JSON.stringify(view));
    if (this.pending.size >= maxViews || this.bytes + bytes.length > maxBytes)
      return this.record(meta.tool, "shadow_overflow");
    this.pending.add({ ...meta, bytes });
    this.bytes += bytes.length;
    this.arm();
  }

  private remove(item: Snapshot) {
    this.pending.delete(item);
    this.bytes -= item.bytes.length;
  }

  take() {
    this.expire();
    const item = this.pending.values().next().value;
    if (item) this.remove(item);
    this.arm();
    return item;
  }

  discard(tool?: string, task?: string) {
    for (const item of this.pending) {
      if (tool !== undefined && item.tool !== tool) continue;
      if (task !== undefined && item.task !== task) continue;
      this.remove(item);
      if (tool !== undefined) this.record(item.tool, "shadow_cancelled");
    }
    this.arm();
  }

  private expire() {
    const now = Date.now();
    for (const item of this.pending)
      if (item.expires <= now) {
        this.remove(item);
        this.record(item.tool, "shadow_expired");
      }
  }

  private arm() {
    clearTimeout(this.timer);
    if (!this.pending.size) return;
    let earliest = Infinity;
    for (const item of this.pending)
      earliest = Math.min(earliest, item.expires);
    this.timer = setTimeout(
      () => {
        this.expire();
        this.arm();
      },
      Math.max(1, earliest - Date.now()),
    ).unref();
  }
}
