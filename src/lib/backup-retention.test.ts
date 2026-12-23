import { describe, expect, it } from "vitest";
import { expired } from "./backup-retention";

const daily = (n: number, from = Date.UTC(2026, 11, 22, 20)) => Array.from({ length: n }, (_, i) => ({ id: i + 1, captured_at: new Date(from - i * 86_400_000) }));
describe("backup retention", () => {
  it("keeps two weeks of days, then weeks, then months", () => {
    const all = daily(500), gone = new Set(expired(all)), kept = all.filter((b) => !gone.has(b.id));
    expect(kept.slice(0, 14).map((b) => b.id)).toEqual(all.slice(0, 14).map((b) => b.id));
    expect(new Set(kept.map((b) => b.captured_at.toISOString().slice(0, 7))).size).toBe(12);
    expect(kept.length).toBeGreaterThanOrEqual(14 + 6 + 10);
    expect(kept.length).toBeLessThanOrEqual(14 + 8 + 12);
  });
  it("keeps the newest of a day and never the last one a school has", () => {
    const d = new Date("2026-12-22T10:00:00Z");
    expect(expired([{ id: 1, captured_at: d }, { id: 2, captured_at: new Date(d.getTime() + 3_600_000) }])).toEqual([1]);
    expect(expired([{ id: 9, captured_at: new Date("2020-01-01") }])).toEqual([]);
    expect(expired([])).toEqual([]);
  });
});
