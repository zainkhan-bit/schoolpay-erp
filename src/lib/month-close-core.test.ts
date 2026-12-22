import { describe, expect, it } from "vitest";
import { addMonths, changed, figuresOf, lastDay, netReceived, notYet, rollForward, type Row } from "./month-close-core";

const row = (k: Row["k"], a: number): Row => ({ k, a, d: "2026-11-10", ref: "x" });
const none = { amount: 0, count: 0 };
describe("figures", () => {
  it("adds in paisa, so many small amounts don't drift", () => {
    const f = figuresOf([row("opening", 0.1), row("fees", 0.2), row("closing", 0.3)], none);
    expect(rollForward(f)).toEqual({ expected: 0.3, agrees: true });
    expect(figuresOf(Array.from({ length: 1000 }, () => row("fees", 0.1)), none).fees).toEqual({ amount: 100, count: 1000 });
  });
  it("notices when start and entries don't make the end", () => expect(rollForward(figuresOf([row("opening", 100), row("collections", -40), row("closing", 61)], none)).agrees).toBe(false));
  it("nets money in and out", () => expect(netReceived(figuresOf([row("received_cash", 500), row("held_in", 50), row("money_refunded", -120)], none))).toBe(430));
  it("lists only what changed", () => expect(changed(figuresOf([row("fees", 10)], none), figuresOf([row("fees", 12)], none)).map((c) => [c.key, c.before, c.after])).toEqual([["fees", 10, 12]]));
});
describe("the order of months", () => {
  it("knows month ends", () => expect([lastDay("2028-02"), lastDay("2026-02"), addMonths("2026-01", -1), addMonths("2026-12", 1)]).toEqual(["2028-02-29", "2026-02-28", "2025-12", "2027-01"]));
  it("waits for the month to end and closes one after the other", () => {
    expect(notYet("2026-11", "2026-11-30", [])).toMatch(/not over/);
    expect(notYet("2026-11", "2026-12-01", [])).toBeNull();
    const closed = [{ month: "2026-09", status: "closed" }];
    expect(notYet("2026-11", "2026-12-01", closed)).toBe("Close October 2026 first.");
    expect(notYet("2026-10", "2026-12-01", closed)).toBeNull();
    expect(notYet("2026-10", "2026-12-01", [...closed, { month: "2026-10", status: "draft" }])).toBeNull();
  });
});
