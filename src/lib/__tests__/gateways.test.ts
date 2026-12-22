import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { gatewayFor, gatewayForAttempt, maskPayload } from "../gateways";
import { demoGateway } from "../gateways/demo";
import { easypaisa, readEasypaisa } from "../gateways/easypaisa";
import { jazzcash, jazzcashHash, jazzcashSigned, jazzcashState, readInquiry } from "../gateways/jazzcash";
import { fromMinorUnits, toMinorUnits } from "../gateways/money";

const salt = "0F5DD14AE2";
const signed = (fields: Record<string, string>) => ({ ...fields, pp_SecureHash: jazzcashHash(fields, salt) });
const config = { sandbox: true, merchant: "MC1", password: "pw", salt, methods: ["MWALLET", "OTC"] };

describe("money", () => {
  it("converts without floating point", () => {
    expect(["1", "1.1", "0.01", "2995.00", "4999.5"].map(toMinorUnits)).toEqual([100, 110, 1, 299500, 499950]);
    expect(["0", "-1", "1.001", "1e3", "", null, "NaN", "99999999999999999"].map(toMinorUnits)).toEqual(Array(8).fill(null));
    expect(fromMinorUnits(110)).toBe("1.10");
  });
});

describe("JazzCash messages", () => {
  it("matches the secure hash example JazzCash publishes", () => {
    expect(jazzcashHash({ pp_Amount: "2995", pp_MerchantID: "MER123", pp_OrderInfo: "A48cvE28" }, salt)).toBe("c7689cda7474eb1adcd343fd0c0b676bad0ba66361cc46db589bdb0da4c1c867");
  });
  it("ignores empty and foreign fields, and refuses tampering, a wrong salt or a missing hash", () => {
    const fields = signed({ pp_Amount: "100", pp_TxnRefNo: "SP1" });
    expect(jazzcashSigned({ ...fields, pp_Empty: "", other: "x", pp_SecureHash: fields.pp_SecureHash.toUpperCase() }, salt)).toBe(true);
    expect(jazzcashSigned({ ...fields, pp_Amount: "101" }, salt)).toBe(false);
    expect(jazzcashSigned({ ...fields, pp_Extra: "1" }, salt)).toBe(false);
    expect(jazzcashSigned(fields, "other")).toBe(false);
    expect(jazzcashSigned({ pp_Amount: "100" }, salt)).toBe(false);
  });
  it("never reads an unknown code as paid or failed", () => {
    expect(["000", "121", "157", "112", "199", "128", "122", "131", "999", "777", ""].map(jazzcashState)).toEqual(["paid", "paid", "pending", "cancelled", "expired", "disputed", "reversed", "refunded", "failed", "pending", "pending"]);
  });
  it("reads an inquiry as paid only when the code and the status agree", () => {
    const inquiry = (code: string, status: string, more = {}) => readInquiry(signed({ pp_ResponseCode: "000", pp_PaymentResponseCode: code, pp_Status: status, ...more }), salt).state;
    expect(inquiry("121", "Completed")).toBe("paid");
    expect(inquiry("121", "Pending")).toBe("pending");
    expect(inquiry("999", "Completed")).toBe("pending");
    expect(inquiry("999", "Failed")).toBe("failed");
    expect(inquiry("999", "")).toBe("not_found");
    expect(readInquiry(signed({ pp_ResponseCode: "000", pp_PaymentResponseCode: "121", pp_Status: "Completed", pp_Amount: "250000", pp_TxnRefNo: "SP9", pp_MerchantID: "MC1", pp_TxnCurrency: "PKR", pp_RetreivalReferenceNo: "123", pp_SettlementDate: "20261224" }), salt))
      .toMatchObject({ amountMinor: 250000, reference: "SP9", merchant: "MC1", currency: "PKR", providerRef: "123", settledOn: "2026-12-24" });
  });
  it("trusts no unsigned or refused inquiry", () => {
    expect(() => readInquiry({ pp_ResponseCode: "000", pp_PaymentResponseCode: "121", pp_Status: "Completed" }, salt)).toThrow(/not signed/);
    expect(() => readInquiry({ pp_ResponseCode: "115" }, salt)).toThrow(/refused/);
    expect(() => readInquiry(signed({ pp_ResponseCode: "104" }), salt)).toThrow();
  });
  it("builds a signed form without the salt, for listed channels only", async () => {
    const gateway = jazzcash(config);
    expect(gateway.methods).toEqual([{ code: "MWALLET", label: "JazzCash wallet" }]);
    const checkout = await gateway.createCheckout({ reference: "SPABC", amountMinor: 123450, invoiceNo: "INV-2026-00001", expiresAt: new Date("2026-12-22T19:30:00Z"), method: "MWALLET", returnUrl: "https://x/r" });
    if (checkout.kind !== "form") throw new Error("form expected");
    expect(checkout.action).toMatch(/^https:\/\/[a-z.]*jazzcash\.com\.pk\//);
    // Karachi time, five hours ahead of UTC.
    expect(checkout.fields).toMatchObject({ pp_Amount: "123450", pp_TxnRefNo: "SPABC", pp_TxnCurrency: "PKR", pp_TxnExpiryDateTime: "20261223003000", pp_ReturnURL: "https://x/r" });
    expect(jazzcashSigned(checkout.fields, salt)).toBe(true);
    expect(JSON.stringify(checkout)).not.toContain(salt);
  });
  it("does not call a refund done or failed when the answer never came or was unsigned", async () => {
    const gateway = jazzcash({ ...config, mpin: "1" }), order = { reference: "SP1", amountMinor: 100, method: "MWALLET" };
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("reset")));
    expect((await gateway.requestRefund(order)).state).toBe("unknown");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ pp_ResponseCode: "000" })));
    expect((await gateway.requestRefund(order)).state).toBe("unknown");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ pp_ResponseCode: "132" })));
    expect((await gateway.requestRefund(order)).state).toBe("failed");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(signed({ pp_ResponseCode: "000", pp_RetreivalReferenceNo: "77" }))));
    expect(await gateway.requestRefund(order)).toMatchObject({ state: "confirmed", providerRef: "77" });
    vi.unstubAllGlobals();
  });
});

describe("Easypaisa inquiry", () => {
  const config = { store: "1", account: "2" };
  const paid = { responseCode: "0000", transactionStatus: "PAID", paymentMode: "MA", storeId: 1, accountNum: "2", orderId: "SP1", transactionAmount: "12.5", transactionId: "9" };
  it("reads a paid order and notices another account or channel", () => {
    expect(readEasypaisa(paid, config)).toMatchObject({ state: "paid", amountMinor: 1250, merchant: "1", reference: "SP1", providerRef: "9" });
    expect(readEasypaisa({ ...paid, accountNum: "3" }, config).merchant).toBe("1/3");
    expect(readEasypaisa({ ...paid, paymentMode: "OTC" }, config).state).toBe("pending");
    expect(readEasypaisa({ responseCode: "0003" }, config).state).toBe("not_found");
  });
  it("needs a mobile number and leaves refunds to its portal", () => {
    const g = easypaisa({ sandbox: true, username: "u", password: "p", store: "1", account: "2" });
    expect([g.needsMobile, g.refunds, g.readNotification({})]).toEqual([true, "manual", null]);
  });
});

describe("choosing a school's account", () => {
  const set = (value: unknown) => { process.env.PAYMENT_WALLET_MERCHANTS = typeof value === "string" ? value : JSON.stringify(value); };
  const before = { ...process.env };
  beforeEach(() => { process.env.PAYMENTS_SANDBOX = "1"; delete process.env.PAYMENTS_LIVE; });
  afterEach(() => { process.env = { ...before }; });
  it("keeps every school on its own account", () => {
    set({ 1: { JazzCash: config }, 2: { JazzCash: { ...config, merchant: "MC2" } } });
    expect([gatewayFor(1, "JazzCash").gateway?.merchant, gatewayFor(2, "JazzCash").gateway?.merchant, gatewayFor(3, "JazzCash").gateway]).toEqual(["MC1", "MC2", null]);
    expect(gatewayForAttempt({ school_id: 1, gateway: "JazzCash", mode: "sandbox", merchant_id: "OLD" }).problem).toMatch(/no longer configured/);
    expect(gatewayForAttempt({ school_id: 1, gateway: "JazzCash", mode: "live", merchant_id: "MC1" }).gateway).toBeNull();
  });
  it.each([
    ["{", /not valid JSON/], [{}, /No JazzCash credentials/], [{ 1: { JazzCash: { ...config, salt: "" } } }, /missing: salt/], [{ 1: { JazzCash: { ...config, sandbox: undefined } } }, /sandbox \(true\) or live/],
    [{ 1: { JazzCash: { ...config, sandbox: false } } }, /PAYMENTS_LIVE/], [{ 1: { JazzCash: { ...config, methods: ["OTC"] } } }, /List the channels/], [{ 1: { JazzCash: { ...config, baseUrl: "https://evil.example" } } }, /baseUrl/],
    [{ 1: { JazzCash: { ...config, sandbox: false, baseUrl: "http://localhost:1" } } }, /PAYMENTS_LIVE|baseUrl/],
  ])("explains a set-up problem without printing values: %j", (value, message) => {
    set(value);
    const { gateway, problem } = gatewayFor(1, "JazzCash");
    expect(gateway).toBeNull();
    expect(problem).toMatch(message);
    expect(problem).not.toContain(salt);
  });
  it("turns sandbox off unless the server allows it", () => {
    set({ 1: { JazzCash: config } });
    delete process.env.PAYMENTS_SANDBOX;
    expect(gatewayFor(1, "JazzCash").problem).toMatch(/PAYMENTS_SANDBOX/);
  });
});

describe("what is stored and shown", () => {
  it("drops secrets and masks personal numbers", () => {
    expect(maskPayload({ pp_Password: "p", pp_SecureHash: "h", pp_MerchantMPIN: "1", pp_MobileNumber: "03001234567", pp_CNIC: "345678", pp_CustomerCardNo: "5123450000000008", pp_Amount: 100, nested: { a: 1 }, empty: "" }))
      .toEqual({ pp_MobileNumber: "••••67", pp_CNIC: "••••78", pp_CustomerCardNo: "••••08", pp_Amount: "100" });
  });
  it("the demo provider speaks the same language", () => {
    expect(demoGateway("JazzCash").readNotification({ outcome: "paid", reference: "SP1", amountMinor: 100 })).toMatchObject({ state: "paid", amountMinor: 100, currency: "PKR" });
    expect(demoGateway("JazzCash").readNotification({ outcome: "hack" })).toBeNull();
  });
});
