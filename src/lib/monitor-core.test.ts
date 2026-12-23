import { describe, expect, it } from "vitest";
import { areaOf, bucketOf, percentile, backupChecks, signalChecks, sourceOf, within, word, type Signals } from "./monitor-core";

const now = new Date("2026-12-23T00:00:00Z");
const quiet: Signals = { errors: 0, last_error: null, requests: 0, failed: 0, buckets: [], messages_waiting: 0, messages_oldest: null, payments_waiting: 0, payments_oldest: null, backup_failed: null, backup_verified: null, restore_failed: null, restore_completed: null, connections: 5, connections_max: 97, slowest_seconds: 0 };
const failing = (s: Partial<Signals>, backups = false) => signalChecks({ ...quiet, ...s }, { backups, now }).filter((c) => !c.ok).map((c) => c.key);

describe("monitoring rules", () => {
  it("a quiet service is healthy, and backups only count once they are expected", () => {
    expect(failing({})).toEqual([]);
    expect(failing({}, true)).toEqual(["restore-drill"]);
    expect(failing({ backup_verified: "2026-12-22T01:00:00Z", restore_completed: "2026-12-01T00:00:00Z" }, true)).toEqual([]);
    const missed = (missing: number, copies_failed = 0) => backupChecks({ schools: 3, missing, oldest: null, copies_failed }).filter((c) => !c.ok).map((c) => c.key);
    expect([missed(0), missed(1), missed(0, 2)]).toEqual([[], ["backup-missed"], ["backup-copy"]]);
  });
  it("a handful of requests can't trip the error rate, many can", () => {
    expect(failing({ requests: 10, failed: 3 })).toEqual([]);
    expect(failing({ requests: 100, failed: 3 })).toEqual(["errors"]);
    expect(failing({ errors: 5 })).toEqual(["errors"]);
  });
  it("latency, connections, stuck work and backlogs", () => {
    expect(failing({ requests: 100, buckets: [0, 0, 0, 90, 0, 10, 0] })).toEqual(["latency"]);
    expect(failing({ connections: 80, slowest_seconds: 31, messages_waiting: 1, payments_waiting: 2 })).toEqual(["connections", "slow-query", "messages", "payments"]);
  });
  it("counts times in buckets", () => {
    expect([1, 100, 101, 9999, 20000].map(bucketOf)).toEqual([0, 0, 1, 5, 6]);
    expect(percentile([50, 40, 0, 0, 10, 0, 0], 0.5)).toBe(100);
    expect(percentile([50, 40, 0, 0, 10, 0, 0], 0.95)).toBe(3000);
    expect(percentile([], 0.5)).toBeNull();
  });
  it("keeps addresses, messages and values out", () => {
    expect(["/", "/invoices/INV-2026-00001?x=1", "/api/cron/payments", "/_next/static/a.js", "/Ali%20Khan"].map(areaOf)).toEqual(["home", "invoices", "api/cron", "assets", "other"]);
    expect(sourceOf("Error: Ali Khan 0300 1234567\n    at node:internal/x\n    at save (/srv/app/.next/server/chunks/a.js:1:2)")).toBe("save (.next/server/chunks/a.js:1:2)");
    expect(word("Ali Khan")).toBe("");
    expect(word("42703")).toBe("42703");
  });
  it("gives up on a slow answer", async () => {
    await expect(within(5, new Promise(() => {}))).rejects.toMatchObject({ name: "TimeoutError" });
    await expect(within(500, Promise.resolve(1))).resolves.toBe(1);
  });
});
