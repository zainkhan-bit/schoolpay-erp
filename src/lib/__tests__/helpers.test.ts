import { describe, expect, it } from "vitest";
import { toCsv } from "../csv";
import { initials, num, pct, pkr, titleCase } from "../format";
import { fill } from "../notify";
import { addDays, tenantFlag, type TenantRow } from "../queries/platform";

describe("format", () => {
  it("formats rupees", () => {
    expect(pkr(18500)).toBe("PKR 18,500");
    expect(pkr(null)).toBe("PKR 0");
    expect(pkr(565000, { compact: true })).toBe("PKR 565K");
    expect(pkr(2_500_000, { compact: true })).toBe("PKR 2.50M");
  });
  it("formats numbers and percentages", () => {
    expect(num(1248)).toBe("1,248");
    expect(pct(1, 4)).toBe("25.0%");
    expect(pct(4, 4)).toBe("100%");
    expect(pct(3, 0)).toBe("0%");
  });
  it("builds initials and title case", () => {
    expect(initials("Ayesha Malik")).toBe("AM");
    expect(titleCase("past_due")).toMatch(/^Past/);
  });
});

describe("csv", () => {
  it("quotes cells and neutralises formulas", () => {
    const out = toCsv(["a", "b"], [["x,y", "=SUM(A1)"], ['say "hi"', 3]]);
    expect(out.startsWith("﻿")).toBe(true);
    expect(out).toContain('"x,y"');
    expect(out).toContain("'=SUM(A1)");
    expect(out).toContain('"say ""hi"""');
  });
});

describe("notification templates", () => {
  it("fills known variables and keeps unknown ones visible", () => {
    expect(fill("Dear {{ parent }}, {{child}} owes {{amount}}", { parent: "Omar", child: "Ayesha" })).toBe("Dear Omar, Ayesha owes {{amount}}");
  });
});

describe("tenant health", () => {
  const base: TenantRow = { id: 1, name: "Cedar", city: "Lahore", status: "active", sync_status: "healthy", created_at: "2026-01-01", plan: "Growth", sub_status: "active", renews_on: "2027-01-01", amount: 45000, billing_cycle: "monthly", students: 10, staff: 2, overdue: 0, last_login: null };
  const today = "2026-12-04";
  it("adds days across month ends", () => {
    expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("puts the most urgent problem first", () => {
    expect(tenantFlag(base, today).label).toBe("Active");
    expect(tenantFlag({ ...base, sync_status: "degraded" }, today).label).toBe("Sync alert");
    expect(tenantFlag({ ...base, overdue: 2, sync_status: "failing" }, today).label).toBe("Overdue");
    expect(tenantFlag({ ...base, status: "suspended", overdue: 2 }, today).label).toBe("Suspended");
    expect(tenantFlag({ ...base, status: "trial", renews_on: "2026-12-10" }, today).label).toBe("Trial due");
    expect(tenantFlag({ ...base, status: "trial", renews_on: "2027-02-10" }, today).label).toBe("Trial");
  });
});
