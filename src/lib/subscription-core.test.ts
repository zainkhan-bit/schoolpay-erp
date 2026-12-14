import { describe, expect, it } from "vitest";
import { downgradeBlocker, effectiveSubscription, periodPrice, withinLimit } from "./subscription-core";

const at = (status: string, renewsOn: string, today: string, extra: Partial<Parameters<typeof effectiveSubscription>[0]> = {}) =>
  effectiveSubscription({ status, renewsOn, graceDays: 7, today, ...extra });

describe("subscription state", () => {
  it("is writable during a trial and the paid period", () => {
    expect(at("trial", "2026-12-20", "2026-12-05")).toMatchObject({ state: "trial", readOnly: false, daysLeft: 15 });
    expect(at("active", "2026-12-20", "2026-12-20")).toMatchObject({ state: "active", readOnly: false, daysLeft: 0 });
    expect(at("past_due", "2026-12-20", "2026-12-10")).toMatchObject({ state: "past_due", readOnly: false });
  });
  it("gives a grace period after the end date, then becomes read-only", () => {
    expect(at("active", "2026-12-01", "2026-12-05")).toMatchObject({ state: "grace", readOnly: false, graceEndsOn: "2026-12-08", daysLeft: 3 });
    expect(at("active", "2026-12-01", "2026-12-08")).toMatchObject({ state: "grace", readOnly: false });
    expect(at("active", "2026-12-01", "2026-12-09")).toMatchObject({ state: "expired", readOnly: true });
    expect(at("trial", "2026-12-01", "2026-12-20")).toMatchObject({ state: "expired", readOnly: true });
    expect(at("active", "2026-12-01", "2026-12-02", { graceDays: 0 })).toMatchObject({ state: "expired", readOnly: true });
  });
  it("treats an expired status as read-only even before the date check", () => {
    expect(at("expired", "2027-01-01", "2026-12-05")).toMatchObject({ state: "expired", readOnly: true });
  });
  it("suspension wins over everything", () => {
    expect(at("active", "2027-01-01", "2026-12-05", { schoolStatus: "suspended" })).toMatchObject({ state: "suspended", readOnly: true });
  });
  it("schools without a subscription are not blocked", () => {
    expect(effectiveSubscription({ status: null, renewsOn: null, graceDays: 7, today: "2026-12-05" })).toMatchObject({ state: "none", readOnly: false });
  });
});

describe("plans", () => {
  it("prices yearly from the plan, or ten months", () => {
    expect(periodPrice({ price_monthly: 15000, price_yearly: null }, "monthly")).toBe(15000);
    expect(periodPrice({ price_monthly: 15000, price_yearly: null }, "yearly")).toBe(150000);
    expect(periodPrice({ price_monthly: 15000, price_yearly: 140000 }, "yearly")).toBe(140000);
  });
  it("enforces limits, with null meaning unlimited", () => {
    expect(withinLimit(299, 300)).toBe(true);
    expect(withinLimit(300, 300)).toBe(false);
    expect(withinLimit(250, 300, 60)).toBe(false);
    expect(withinLimit(10_000, null)).toBe(true);
  });
  it("refuses a downgrade the school doesn't fit into", () => {
    const plan = { max_students: 300, max_staff: 25, max_campuses: 1 };
    expect(downgradeBlocker({ students: 280, staff: 20, campuses: 1 }, plan)).toBeNull();
    expect(downgradeBlocker({ students: 301, staff: 20, campuses: 1 }, plan)).toBe("students");
    expect(downgradeBlocker({ students: 200, staff: 26, campuses: 1 }, plan)).toBe("staff");
    expect(downgradeBlocker({ students: 200, staff: 20, campuses: 2 }, plan)).toBe("campuses");
    expect(downgradeBlocker({ students: 200, staff: 999, campuses: 1 }, { ...plan, max_staff: null })).toBeNull();
  });
});
