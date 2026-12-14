import { createHmac, timingSafeEqual } from "node:crypto";

type Fields = Record<string, unknown>;
type Order = { reference: string; amountMinor: number };

export function toMinorUnits(value: unknown) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) return null;
  const minor = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

export function jazzcashHash(fields: Fields, salt: string) {
  const signed = Object.keys(fields).filter(key => key !== "pp_SecureHash" &&
    (key.startsWith("pp_") || key.startsWith("ppmpf_")) &&
    fields[key] != null && fields[key] !== "").sort();
  return createHmac("sha256", salt).update([salt, ...signed.map(key => String(fields[key]))].join("&")).digest("hex");
}

export function jazzcashSettlement(fields: Fields, order: Order, merchant: string, salt: string, stage: "purchase" | "inquiry") {
  const signature = String(fields.pp_SecureHash ?? "");
  if (!/^[a-f\d]{64}$/i.test(signature) || !timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(jazzcashHash(fields, salt), "hex"))) return null;
  if (fields.pp_TxnRefNo !== order.reference || fields.pp_MerchantID !== merchant ||
      String(fields.pp_Amount) !== String(order.amountMinor) || fields.pp_TxnCurrency !== "PKR" ||
      fields.pp_ResponseCode !== "000") return null;
  if (stage === "inquiry" && (fields.pp_PaymentResponseCode !== "121" || fields.pp_Status !== "Completed")) return null;
  const reference = fields.pp_RetrievalReferenceNo ?? fields.pp_RetreivalReferenceNo;
  return typeof reference === "string" && /^[\w-]{1,80}$/.test(reference) ? reference : null;
}

export function easypaisaSettlement(fields: Fields, order: Order, store: string, account: string) {
  if (fields.responseCode !== "0000" || fields.transactionStatus !== "PAID" || fields.paymentMode !== "MA" ||
      String(fields.storeId) !== store || String(fields.accountNum) !== account ||
      fields.orderId !== order.reference || toMinorUnits(fields.transactionAmount) !== order.amountMinor) return null;
  return order.reference;
}
