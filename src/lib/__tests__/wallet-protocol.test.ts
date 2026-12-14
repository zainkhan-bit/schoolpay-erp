import { expect, it } from "vitest";
import { easypaisaSettlement, jazzcashSettlement, jazzcashHash, toMinorUnits } from "../wallet-protocol";

const expected = { reference: "SP012345678912345678", amountMinor: 100500 };
it("requires independently confirmed Easypaisa status and exact merchant, amount and order", () => {
  const paid = { orderId: expected.reference, storeId: 42, accountNum: "5011", paymentMode: "MA", transactionAmount: "1005.00", transactionStatus: "PAID", responseCode: "0000" };
  expect(easypaisaSettlement(paid, expected, "42", "5011")).toBe(expected.reference);
  expect(easypaisaSettlement({ ...paid, transactionStatus: "PENDING" }, expected, "42", "5011")).toBeNull();
  expect(easypaisaSettlement({ ...paid, transactionAmount: "1005.01" }, expected, "42", "5011")).toBeNull();
  expect(easypaisaSettlement({ ...paid, accountNum: "9999" }, expected, "42", "5011")).toBeNull();
  expect(toMinorUnits("1.111")).toBeNull();
});

it("does not settle a signed JazzCash response without the exact amount or a confirmed payment status", () => {
  const salt = "local-test-salt";
  const paid = { pp_TxnRefNo: expected.reference, pp_MerchantID: "m1", pp_Amount: "100500", pp_TxnCurrency: "PKR", pp_ResponseCode: "000", pp_PaymentResponseCode: "121", pp_Status: "Completed", pp_RetrievalReferenceNo: "transaction123" };
  const sign = (fields: Record<string, string>) => ({ ...fields, pp_SecureHash: jazzcashHash(fields, salt) });
  expect(jazzcashSettlement(sign(paid), expected, "m1", salt, "inquiry")).toBe("transaction123");
  expect(jazzcashSettlement(sign({ ...paid, pp_Amount: "" }), expected, "m1", salt, "inquiry")).toBeNull();
  expect(jazzcashSettlement({ ...sign(paid), pp_Status: "Pending" }, expected, "m1", salt, "inquiry")).toBeNull();
});

it("initiates an Easypaisa wallet once and settles from the authenticated inquiry", async () => {
  const { vi } = await import("vitest");
  const { confirmWallet } = await import("../wallet-gateways");
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ responseCode: "0000", orderId: expected.reference }))
    .mockResolvedValueOnce(Response.json({
      orderId: expected.reference, storeId: 42, accountNum: "5011", paymentMode: "MA",
      transactionAmount: "1005.00", transactionStatus: "PAID", responseCode: "0000",
    }));
  vi.stubGlobal("fetch", fetchMock);
  try {
    const provider = { provider: "Easypaisa" as const, sandbox: true, username: "sandbox", password: "example", store: "42", account: "5011" };
    const result = await confirmWallet(provider, expected, { mobile: "03001234567", cnic: "", email: "parent@example.com" });
    expect(result).toBe(expected.reference);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/initiate-ma-transaction$/);
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/inquire-transaction$/);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ orderId: expected.reference, storeId: "42", accountNum: "5011" });
  } finally {
    vi.unstubAllGlobals();
  }
});
