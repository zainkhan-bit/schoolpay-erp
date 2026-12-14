import { describe, expect, it } from "vitest";
import { allocatePayment, concession, invoiceBalance, invoiceStatus } from "../fees-core";

describe("invoiceBalance", () => {
  it("subtracts concession and payments and adds fines", () => {
    expect(invoiceBalance({ amount: 12000, discount: 1200, fine: 500, paid: 3000 })).toBe(8300);
  });
  it("never goes below zero", () => {
    expect(invoiceBalance({ amount: 5000, discount: 0, fine: 0, paid: 6000 })).toBe(0);
  });
});

describe("concession", () => {
  it("rounds to whole rupees and clamps the percentage", () => {
    expect(concession(12500, 15)).toBe(1875);
    expect(concession(3333, 10)).toBe(333);
    expect(concession(5000, 150)).toBe(5000);
    expect(concession(5000, -5)).toBe(0);
  });
});

describe("allocatePayment", () => {
  const open = [{ id: 1, balance: 3000 }, { id: 2, balance: 5000 }, { id: 3, balance: 2000 }];
  it("clears the oldest invoices first", () => {
    expect(allocatePayment(open, 6000)).toEqual({ lines: [{ id: 1, apply: 3000, settles: true }, { id: 2, apply: 3000, settles: false }] });
  });
  it("previews a partial split and rejects an overpayment", () => {
    const invoices = [{ id: 1, balance: 2000 }, { id: 2, balance: 1500 }];
    expect(allocatePayment(invoices, 5000)).toHaveProperty("error");
    expect(allocatePayment(invoices, 3000)).toEqual({ lines: [
      { id: 1, apply: 2000, settles: true }, { id: 2, apply: 1000, settles: false },
    ] });
  });
  it("settles everything with the exact balance", () => {
    const r = allocatePayment(open, 10000);
    expect("lines" in r && r.lines.every((l) => l.settles)).toBe(true);
  });
  it("rejects overpayment, zero amounts and students with nothing due", () => {
    expect(allocatePayment(open, 10001)).toHaveProperty("error");
    expect(allocatePayment(open, 0)).toHaveProperty("error");
    expect(allocatePayment([], 500)).toEqual({ error: "This student has no outstanding balance." });
  });
  it("handles balances that arrive as strings from the database", () => {
    expect(allocatePayment([{ id: 9, balance: "1500.50" as unknown as number }], 1500.5)).toEqual({ lines: [{ id: 9, apply: 1500.5, settles: true }] });
  });
});

describe("invoiceStatus", () => {
  it("moves between unpaid, partial, paid and overdue", () => {
    expect(invoiceStatus(5000, 5000, "2026-12-10", "2026-12-05")).toBe("paid");
    expect(invoiceStatus(5000, 1000, "2026-12-10", "2026-12-05")).toBe("partial");
    expect(invoiceStatus(5000, 0, "2026-12-10", "2026-12-05")).toBe("unpaid");
    expect(invoiceStatus(5000, 0, "2026-12-01", "2026-12-05")).toBe("overdue");
  });
});

describe("invoice presentation", () => {
  it("classifies a past-due unpaid invoice and keeps void invoices ineligible", async () => {
    const { payableInvoice, displayInvoiceStatus } = await import("../fees-core");
    expect(displayInvoiceStatus({ status: "unpaid", balance: 500, due_on: "2026-12-12" }, "2026-12-13")).toBe("overdue");
    expect(payableInvoice({ status: "void", balance: 500 })).toBe(false);
    expect(payableInvoice({ status: "partial", balance: 0 })).toBe(false);
  });
});
