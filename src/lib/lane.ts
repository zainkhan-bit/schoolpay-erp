/** Thrown when there is no room right now. Nothing was started, so trying again later is safe. */
export class BusyError extends Error {
  name = "BusyError";
  /** Next.js passes this word on to the error screen, which then says "busy" instead of "failed". */
  digest = "BUSY";
  constructor(what: string) { super(`No room: ${what}`); }
}
export const isBusy = (e: unknown) => (e as { digest?: unknown } | null)?.digest === "BUSY";

/** Lets `room` pieces of work run at once. Others wait in order, for `patience` milliseconds at most and only while the queue is short. */
export class Lane {
  private running = 0;
  private queue: (() => void)[] = [];
  constructor(private name: string, private room: number, private patience: number, private longest = 500) {}

  async enter(): Promise<() => void> {
    if (this.running >= this.room) {
      if (this.queue.length >= this.longest) throw new BusyError(this.name);
      await new Promise<void>((go, no) => {
        const turn = () => { clearTimeout(timer); go(); };
        const timer = setTimeout(() => { this.queue.splice(this.queue.indexOf(turn), 1); no(new BusyError(this.name)); }, this.patience);
        this.queue.push(turn);
      });
      // The one who left handed its place over, so the count stays as it is.
    } else this.running++;
    let left = false;
    return () => {
      if (left) return;
      left = true;
      const next = this.queue.shift();
      if (next) next(); else this.running--;
    };
  }
  async run<T>(fn: () => T | PromiseLike<T>): Promise<T> {
    const leave = await this.enter();
    try { return await fn(); } finally { leave(); }
  }
}
