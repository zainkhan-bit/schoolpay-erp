import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { GatewayError, postJson, type Checkout, type PaymentGateway, type ProviderReport, type ProviderState, type RefundResult } from "./types";

/**
 * JazzCash hosted checkout ("page redirection"): the family's browser posts a signed form to JazzCash, pays there by card
 * or JazzCash wallet, and JazzCash reports back through the browser return, a server-to-server IPN and a status inquiry.
 * Card details never reach this app. See docs/ONLINE_PAYMENTS.md for the merchant set-up.
 */
export type JazzCashConfig = {
  sandbox: boolean; merchant: string; password: string; salt: string;
  /** Merchant MPIN. JazzCash asks for it on refunds; without it refunds are done in the merchant portal. */
  mpin?: string;
  /** Channels in the merchant agreement. */
  methods?: string[];
  /** "current" is the payment-orchestrator platform; "classic" the older payments.jazzcash.com.pk one. The onboarding pack says which. */
  platform?: "current" | "classic";
  /** Local simulator only (see gatewayFor). */
  baseUrl?: string;
};

/** Cash vouchers (OTC) are left out on purpose: they stay unpaid for days and would block the invoice. */
export const JAZZCASH_METHODS: Record<string, string> = { MWALLET: "JazzCash wallet", MPAY: "Debit or credit card", RAASTQR: "Raast QR" };

const PLATFORMS = {
  current: {
    host: () => "https://onlinepayments.jazzcash.com.pk/payment-orchestrator",
    checkout: "/CustomerPortal/transactionmanagement/merchantform", inquiry: "/api/v2/rest/payments/status/inquiry",
    walletRefund: "/api/v1/rest/payments/m-wallet/refund", cardRefund: "/api/v1/rest/payments/mpgs/v2.0/authorize/refund",
  },
  classic: {
    host: (sandbox: boolean) => `https://${sandbox ? "sandbox" : "payments"}.jazzcash.com.pk`,
    checkout: "/CustomerPortal/transactionmanagement/merchantform/", inquiry: "/ApplicationAPI/API/PaymentInquiry/Inquire",
    walletRefund: "/ApplicationAPI/API/Purchase/domwalletrefundtransaction", cardRefund: "/ApplicationAPI/API/authorize/Refund",
  },
};

type Fields = Record<string, unknown>;

/** HMAC-SHA256 keyed with the integrity salt over the salt and every non-empty pp field, ordered by field name. */
export function jazzcashHash(fields: Fields, salt: string) {
  const signed = Object.keys(fields).filter((key) => key !== "pp_SecureHash" && (key.startsWith("pp_") || key.startsWith("ppmpf_")) &&
    fields[key] != null && String(fields[key]).trim() !== "").sort();
  return createHmac("sha256", salt).update([salt, ...signed.map((key) => String(fields[key]))].join("&"), "latin1").digest("hex");
}

export function jazzcashSigned(fields: Fields, salt: string) {
  const given = String(fields.pp_SecureHash ?? "");
  return /^[a-f\d]{64}$/i.test(given) && timingSafeEqual(Buffer.from(given, "hex"), Buffer.from(jazzcashHash(fields, salt), "hex"));
}

const CODES: [ProviderState, string[]][] = [
  ["paid", ["000", "121"]],
  ["pending", ["013", "119", "120", "124", "157", "210"]],
  ["cancelled", ["112", "129", "410", "412"]],
  ["expired", ["134", "199"]],
  ["disputed", ["126", "128"]],
  ["reversed", ["122"]],
  ["refunded", ["131"]],
  ["not_found", ["109"]],
  ["failed", ["001", "002", "003", "014", "015", "016", "024", "046", "051", "055", "058", "059", "060", "062", "063", "066", "067", "095", "101", "102", "103",
    "104", "105", "106", "107", "108", "110", "111", "113", "117", "118", "127", "156", "402", "404", "405", "408", "409", "411", "414", "415", "416", "419", "421", "422",
    "423", "424", "425", "426", "429", "430", "446", "448", "456", "459", "460", "922", "923", "925", "926", "929", "999"]],
];
/** A code that isn't listed is treated as still open, so an unknown answer can never mark a payment as failed or paid. */
export const jazzcashState = (code: string): ProviderState => CODES.find(([, codes]) => codes.includes(code))?.[0] ?? "pending";

const text = (v: unknown) => (v == null || String(v).trim() === "" ? undefined : String(v).trim());
const minor = (v: unknown) => (/^\d{1,13}$/.test(String(v ?? "")) ? Number(v) : undefined);
const day = (v: unknown) => {
  const m = /^(20\d{2})-?(\d{2})-?(\d{2})/.exec(String(v ?? ""));
  return m ? `${m[1]}-${m[2]}-${m[3]}` : undefined;
};

/** Reads the fields shared by the browser return, the IPN and the inquiry. `code` is the payment's own code. */
function report(fields: Fields, code: string, message?: string): ProviderReport {
  return {
    state: jazzcashState(code), code, message: (message ?? text(fields.pp_ResponseMessage) ?? "").slice(0, 200),
    reference: text(fields.pp_TxnRefNo), merchant: text(fields.pp_MerchantID), amountMinor: minor(fields.pp_Amount), currency: text(fields.pp_TxnCurrency),
    // JazzCash spells this field differently from one API to the next.
    providerRef: text(fields.pp_RetrievalReferenceNo ?? fields.pp_RetreivalReferenceNo)?.slice(0, 80), method: text(fields.pp_TxnType),
    settledOn: day(fields.pp_SettlementDate),
  };
}

/** Status inquiry: the outer code says whether the question was answered, the inner one what happened to the payment. */
export function readInquiry(fields: Fields, salt: string): ProviderReport {
  const outer = String(fields.pp_ResponseCode ?? "");
  if (outer === "101" || outer === "115") throw new GatewayError("JazzCash refused the merchant credentials.", "credentials");
  if (!jazzcashSigned(fields, salt)) throw new GatewayError("JazzCash’s answer was not signed with this merchant’s integrity salt.", "signature");
  if (outer === "109") return { ...report(fields, outer), state: "not_found" };
  if (outer !== "000") throw new GatewayError(text(fields.pp_ResponseMessage) ?? "JazzCash did not answer the status inquiry.", "rejected");
  const status = String(fields.pp_Status ?? "").toLowerCase(), code = String(fields.pp_PaymentResponseCode ?? "");
  const found = report(fields, code, text(fields.pp_PaymentResponseMessage));
  // An order JazzCash has no record of comes back with an empty status and a generic failure code.
  if (!status) return { ...found, state: "not_found" };
  // "Paid" needs both the code and the word; anything that disagrees stays open.
  if (found.state === "paid" && status !== "completed") return { ...found, state: "pending" };
  if (status === "completed" && !["paid", "refunded", "reversed", "disputed"].includes(found.state)) return { ...found, state: "pending" };
  if (status === "pending" && ["failed", "cancelled", "expired"].includes(found.state)) return { ...found, state: "pending" };
  return found;
}

const karachi = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Karachi", dateStyle: "short", timeStyle: "medium" });
const stamp = (date: Date) => karachi.format(date).replace(/\D/g, "");

export function jazzcash(config: JazzCashConfig): PaymentGateway {
  const platform = PLATFORMS[config.platform ?? "current"];
  const base = config.baseUrl ?? platform.host(config.sandbox);
  const account = { pp_MerchantID: config.merchant, pp_Password: config.password };
  const sign = (fields: Record<string, string>) => ({ ...fields, pp_SecureHash: jazzcashHash(fields, config.salt) });
  const inquire = async (reference: string) => readInquiry(await postJson(base + platform.inquiry,
    sign({ ...account, pp_TxnRefNo: reference, ...(config.platform === "classic" ? { pp_Version: "1.1" } : {}) })), config.salt);

  return {
    provider: "JazzCash", mode: config.sandbox ? "sandbox" : "live", merchant: config.merchant, needsMobile: false,
    methods: (config.methods ?? []).filter((m) => m in JAZZCASH_METHODS).map((code) => ({ code, label: JAZZCASH_METHODS[code] })),
    refunds: config.mpin ? "api" : "manual",

    async createCheckout(order): Promise<Checkout> {
      return {
        kind: "form", action: base + platform.checkout,
        fields: sign({
          ...account, pp_Version: "1.1", pp_TxnType: order.method, pp_Language: "EN", pp_TxnRefNo: order.reference, pp_Amount: String(order.amountMinor),
          pp_TxnCurrency: "PKR", pp_TxnDateTime: stamp(new Date()), pp_TxnExpiryDateTime: stamp(order.expiresAt),
          pp_BillReference: order.invoiceNo.replace(/[^A-Za-z0-9]/g, "").slice(-20) || order.reference, pp_Description: "School fee", pp_ReturnURL: order.returnUrl,
        }),
      };
    },
    checkStatus: (order) => inquire(order.reference),
    readNotification: (fields) => jazzcashSigned(fields, config.salt) ? report(fields, String(fields.pp_ResponseCode ?? "")) : null,

    acknowledge: () => sign({ pp_ResponseCode: "000", pp_ResponseMessage: "Notification received" }),

    async requestRefund(order): Promise<RefundResult> {
      if (!config.mpin) return { state: "failed", message: "Refunds are not enabled for this merchant account." };
      const wallet = order.method === "MWALLET";
      let answer: Fields;
      try {
        answer = await postJson(base + (wallet ? platform.walletRefund : platform.cardRefund), sign({
          ...account, pp_TxnRefNo: order.reference, pp_Amount: String(order.amountMinor), pp_TxnCurrency: "PKR", pp_MerchantMPIN: config.mpin,
        }));
      } catch {
        // The request may have arrived before the connection broke: never send it again by itself.
        return { state: "unknown", message: "JazzCash did not answer. Check the merchant portal before trying again." };
      }
      const code = String(answer.pp_ResponseCode ?? answer.ResponseCode ?? answer.responseCode ?? "");
      const message = String(answer.pp_ResponseMessage ?? answer.ResponseMessage ?? answer.responseMessage ?? "").slice(0, 200);
      const providerRef = text(answer.pp_RetrievalReferenceNo ?? answer.pp_RetreivalReferenceNo ?? answer.RetrievalReferenceNo)?.slice(0, 80);
      if (code === "000") {
        // Card refunds answer without pp_ fields, so there the HTTPS connection to JazzCash is the only proof of origin.
        if ("pp_ResponseCode" in answer && !jazzcashSigned(answer, config.salt)) return { state: "unknown", message: "JazzCash’s refund answer had a wrong signature." };
        return { state: "confirmed", providerRef, message };
      }
      return { state: ["failed", "not_found"].includes(jazzcashState(code)) || ["115", "132", "462"].includes(code) ? "failed" : "unknown", message: message || `JazzCash code ${code || "missing"}` };
    },

    async testConnection() {
      try {
        // Asks about an order that can't exist: a signed "no such order" proves the merchant ID, password and salt.
        await inquire(`SPTEST${randomBytes(6).toString("hex").toUpperCase()}`);
        return { ok: true, message: "JazzCash accepted the merchant ID, password and integrity salt." };
      } catch (e) {
        return { ok: false, message: e instanceof GatewayError ? e.message : "The connection test failed." };
      }
    },
  };
}
