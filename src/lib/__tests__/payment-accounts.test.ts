import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { accountGateway, accountErrors, accountLabel, accountStatus, cleanNumber, hiddenReason, inCheckoutOrder, methodName, secretScope, transferKey, validIban, type Account } from "../payment-accounts";
import { openSecrets, sealSecrets, secretsReady } from "../secret-box";

const before = { ...process.env };
beforeEach(() => { process.env.PAYMENT_SECRETS_KEY = "a".repeat(64); process.env.PAYMENTS_SANDBOX = "1"; for (const k of ["PAYMENTS_LIVE", "PAYMENT_SECRETS_KEY_OLD", "PAYMENTS_SIMULATOR_ORIGIN"]) delete process.env[k]; });
afterEach(() => { process.env = { ...before }; });

const base: Account = {
  id: 1, school_id: 1, kind: "checkout", provider: "JazzCash", environment: "sandbox", label: "", details: { channels: ["MWALLET"], saved: ["password", "salt"] }, merchant_id: "MC12345", secrets: null,
  state: "enabled", check_state: "ok", check_message: "", checked_at: null, callbacks_confirmed_at: null, priority: 1, trouble: false, replaces_id: null, version: "v",
};
const sealed = (a: Account, values = { password: "pw-1", salt: "salt-1" }) => ({ ...a, secrets: sealSecrets(values, secretScope(a)) });
const bank: Account = { ...base, kind: "bank", provider: "Bank", environment: "manual", merchant_id: "", details: { bank: "HBL", title: "Cedar School", number: "0042-7788-0001", instructions: "Transfer the exact amount." } };

describe("stored credentials", () => {
  it("open only with the key, school, provider and system they were saved for", () => {
    const box = sealSecrets({ password: "pw" }, "payment:1:JazzCash:sandbox");
    expect(box).not.toContain("pw");
    expect(openSecrets(box, "payment:1:JazzCash:sandbox")).toEqual({ password: "pw" });
    for (const scope of ["payment:2:JazzCash:sandbox", "payment:1:Easypaisa:sandbox", "payment:1:JazzCash:live"]) expect(openSecrets(box, scope)).toBeNull();
    process.env.PAYMENT_SECRETS_KEY = "b".repeat(64);
    expect(openSecrets(box, "payment:1:JazzCash:sandbox")).toBeNull();
    process.env.PAYMENT_SECRETS_KEY_OLD = "a".repeat(64);
    expect(openSecrets(box, "payment:1:JazzCash:sandbox")).toEqual({ password: "pw" });
  });
  it("refuse a damaged value and a server without a proper key", () => {
    const box = sealSecrets({ password: "pw" }, "x");
    expect(openSecrets(box.slice(0, -6) + "AAAAA=", "x")).toBeNull();
    expect(openSecrets("rubbish", "x")).toBeNull();
    process.env.PAYMENT_SECRETS_KEY = "short";
    expect(secretsReady()).toBe(false);
    expect(() => sealSecrets({}, "x")).toThrow(/PAYMENT_SECRETS_KEY/);
  });
});

describe("account details", () => {
  it("checks IBANs, account numbers and wallet numbers", () => {
    expect(validIban("PK36SCBL0000001123456702")).toBe(true);
    expect(validIban("PK36SCBL0000001123456703")).toBe(false);
    expect(cleanNumber(" pk36 scbl-0000 0011 2345 6702 ")).toBe("PK36SCBL0000001123456702");
    expect(accountErrors(bank)).toEqual({});
    expect(Object.keys(accountErrors({ ...bank, details: { bank: "", title: "", number: "12", instructions: "Pay" } })).sort()).toEqual(["bank", "instructions", "number", "title"]);
    const wallet = { ...bank, kind: "wallet" as const, provider: "Easypaisa" };
    expect(accountErrors({ ...wallet, details: { ...bank.details, number: "03001234567" } })).toEqual({});
    expect(accountErrors({ ...wallet, details: { ...bank.details, number: "0421234567" } })).toHaveProperty("number");
  });
  it("lists exactly what a provider still needs", () => {
    expect(accountErrors(base)).toEqual({});
    expect(Object.keys(accountErrors({ ...base, merchant_id: "", details: {} })).sort()).toEqual(["channels", "merchant_id", "password", "salt"]);
    expect(Object.keys(accountErrors({ ...base, provider: "Easypaisa", details: { saved: ["password"] } })).sort()).toEqual(["account", "username"]);
    expect(accountErrors({ ...base, environment: "demo", details: {} })).toEqual({});
  });
  it("names methods by how they are confirmed and masks numbers for staff", () => {
    expect([methodName(base), methodName({ ...base, kind: "wallet" }), methodName(bank)]).toEqual(["JazzCash Checkout", "JazzCash Wallet Transfer", "Bank Transfer"]);
    expect(accountLabel(bank)).toBe("HBL · ••0001");
    expect(accountLabel(base)).not.toContain("MC12345");
  });
  it("gives one clear status", () => {
    const label = (over: Partial<Account>) => accountStatus({ ...base, ...over }).label;
    expect(label({})).toBe("Enabled");
    expect(label({ state: "draft", check_state: "none" })).toBe("Setup required");
    expect(label({ state: "draft" })).toBe("Ready in sandbox");
    expect(label({ state: "draft", environment: "live" })).toBe("Ready to enable");
    expect(label({ state: "disabled" })).toBe("Disabled");
    expect(label({ check_state: "error" })).toBe("Connection error");
  });
  it("compares transfer references the way people retype them", () => {
    expect(new Set(["FT 2612-0099 a", "ft26120099A", "FT-26120099-A"].map(transferKey)).size).toBe(1);
  });
});

describe("what families can use", () => {
  it("keeps the school's order and moves a silent provider behind the backups", () => {
    const list = [{ id: 1, priority: 1, trouble: true }, { id: 2, priority: 2, trouble: false }, { id: 3, priority: 3, trouble: false }];
    expect(inCheckoutOrder(list).map((a) => a.id)).toEqual([2, 3, 1]);
    expect(inCheckoutOrder(list.map((a) => ({ ...a, trouble: false }))).map((a) => a.id)).toEqual([1, 2, 3]);
  });
  it("hides accounts of the other system, failed tests and unreadable credentials", () => {
    const a = sealed(base);
    expect(hiddenReason(a)).toBeNull();
    expect(hiddenReason({ ...a, check_state: "error" })).toMatch(/test failed/);
    expect(hiddenReason({ ...a, school_id: 2 })).toMatch(/can’t be read/);
    process.env.PAYMENTS_LIVE = "1";
    expect(hiddenReason(a)).toMatch(/Sandbox payments are turned off/);
    expect(hiddenReason(sealed({ ...base, environment: "live" }))).toBeNull();
    delete process.env.PAYMENTS_LIVE;
    expect(hiddenReason(sealed({ ...base, environment: "live" }))).toMatch(/Live payments are turned off/);
    expect(hiddenReason(bank)).toBeNull();
  });
  it("builds each school's own client and never repeats a secret in a problem", () => {
    expect(accountGateway(sealed(base)).gateway).toMatchObject({ provider: "JazzCash", mode: "sandbox", merchant: "MC12345" });
    expect(accountGateway(sealed({ ...base, environment: "live" })).gateway?.mode).toBe("live");
    const broken = accountGateway({ ...sealed(base), school_id: 9 });
    expect(broken.gateway).toBeNull();
    expect(broken.problem).not.toMatch(/pw-1|salt-1/);
    expect(accountGateway(bank).gateway).toBeNull();
  });
  it("sends only made-up merchants to the local simulator, never a live or real one", async () => {
    process.env.PAYMENTS_SIMULATOR_ORIGIN = "http://localhost:3199";
    const target = async (a: Account) => {
      const c = await accountGateway(sealed(a)).gateway!.createCheckout({ reference: "SP1", amountMinor: 100, invoiceNo: "I", expiresAt: new Date(), method: "MWALLET", returnUrl: "https://x/r" });
      return c.kind === "form" ? new URL(c.action).hostname : "";
    };
    expect(await target({ ...base, merchant_id: "SIM7" })).toBe("localhost");
    expect(await target(base)).toMatch(/jazzcash\.com\.pk$/);
    expect(await target({ ...base, merchant_id: "SIM7", environment: "live" })).toMatch(/jazzcash\.com\.pk$/);
    process.env.PAYMENTS_SIMULATOR_ORIGIN = "http://evil.example:80";
    expect(await target({ ...base, merchant_id: "SIM7" })).toMatch(/jazzcash\.com\.pk$/);
  });
});
