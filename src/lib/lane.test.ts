import { describe, expect, it } from "vitest";
import { BusyError, isBusy, Lane } from "./lane";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
describe("limited room", () => {
  it("never runs more than its room at once and serves in order", async () => {
    const lane = new Lane("test", 2, 1000), order: number[] = [];
    let now = 0, most = 0;
    await Promise.all([0, 1, 2, 3, 4, 5].map((i) => lane.run(async () => { most = Math.max(most, ++now); order.push(i); await wait(5); now--; })));
    expect(most).toBe(2);
    expect(order).toEqual([0, 1, 2, 3, 4, 5]);
  });
  it("gives up after its patience, and the place is not lost", async () => {
    const lane = new Lane("test", 1, 20), leave = await lane.enter();
    await expect(lane.enter()).rejects.toBeInstanceOf(BusyError);
    leave();
    leave(); // twice does no harm
    expect(await lane.run(() => "in")).toBe("in");
    const again = await lane.enter();
    await expect(lane.enter()).rejects.toSatisfy(isBusy);
    again();
  });
  it("refuses at once when the queue is full, and frees the place after an error", async () => {
    const lane = new Lane("test", 1, 1000, 1), leave = await lane.enter(), waiting = lane.enter();
    await expect(lane.enter()).rejects.toBeInstanceOf(BusyError);
    leave();
    (await waiting)();
    await expect(lane.run(() => { throw new Error("x"); })).rejects.toThrow("x");
    expect(await lane.run(() => 1)).toBe(1);
  });
});
