import { easypaisaSettlement, jazzcashHash, jazzcashSettlement } from "./wallet-protocol";

type JazzCash = { provider: "JazzCash"; sandbox: boolean; merchant: string; password: string; salt: string; transactionType?: "MPAY" | "MWALLET" };
type Easypaisa = { provider: "Easypaisa"; sandbox: boolean; username: string; password: string; store: string; account: string };
type Gateway = JazzCash | Easypaisa;
type Order = { reference: string; amountMinor: number };
type Customer = { mobile: string; cnic: string; email: string };

export function walletGateway(school: number, name: string): Gateway | null {
  if (process.env.PAYMENTS_LIVE !== "1") return null;
  try {
    const config = JSON.parse(process.env.PAYMENT_WALLET_MERCHANTS ?? "{}")[school]?.[name];
    if (!config || typeof config.sandbox !== "boolean" || (config.sandbox && process.env.PAYMENTS_SANDBOX !== "1")) return null;
    const keys = name === "JazzCash" ? ["merchant", "password", "salt"] :
      name === "Easypaisa" ? ["username", "password", "store", "account"] : [];
    if (!keys.length || !keys.every(key => typeof config[key] === "string" && config[key].length)) return null;
    if (name === "JazzCash" && config.transactionType != null && !["MPAY", "MWALLET"].includes(config.transactionType)) return null;
    return { ...config, provider: name };
  } catch {
    return null;
  }
}

const karachiTime = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Karachi", dateStyle: "short", timeStyle: "medium" });
function providerDate(date: Date) {
  return karachiTime.format(date).replace(/\D/g, "");
}

async function post(url: string, body: Record<string, string>, headers: Record<string, string> = {}) {
  const response = await fetch(url, {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(12_000),
    headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error("Wallet provider unavailable");
  return await response.json() as Record<string, unknown>;
}

export async function confirmWallet(gateway: Gateway, order: Order, customer?: Customer) {
  if (gateway.provider === "JazzCash") {
    const host = gateway.sandbox ? "sandbox.jazzcash.com.pk" : "payments.jazzcash.com.pk";
    const credentials = { pp_MerchantID: gateway.merchant, pp_Password: gateway.password, pp_TxnRefNo: order.reference };
    const now = new Date();
    const fields = customer ? {
      ...credentials, pp_Version: "1.1", pp_TxnType: gateway.transactionType ?? "MPAY", pp_Language: "EN",
      pp_MobileNumber: customer.mobile, pp_CNIC: customer.cnic, pp_Amount: String(order.amountMinor),
      pp_TxnCurrency: "PKR", pp_TxnDateTime: providerDate(now),
      pp_TxnExpiryDateTime: providerDate(new Date(now.getTime() + 15 * 60_000)),
      pp_BillReference: order.reference, pp_Description: "School fee",
    } : credentials;
    const path = customer ? "2.0/Purchase/DoMWalletTransaction" : "PaymentInquiry/Inquire";
    const response = await post(`https://${host}/ApplicationAPI/API/${path}`, { ...fields, pp_SecureHash: jazzcashHash(fields, gateway.salt) });
    return jazzcashSettlement(response, order, gateway.merchant, gateway.salt, customer ? "purchase" : "inquiry");
  }

  const host = gateway.sandbox ? "easypaystg.easypaisa.com.pk" : "easypay.easypaisa.com.pk";
  const url = `https://${host}/easypay-service/rest/v4`;
  const headers = { Credentials: Buffer.from(`${gateway.username}:${gateway.password}`).toString("base64") };
  const fields = { orderId: order.reference, storeId: gateway.store };
  if (customer) {
    await post(`${url}/initiate-ma-transaction`, {
      ...fields, transactionAmount: (order.amountMinor / 100).toFixed(2), transactionType: "MA",
      mobileAccountNo: customer.mobile, emailAddress: customer.email,
    }, headers);
  }
  const response = await post(`${url}/inquire-transaction`, { ...fields, accountNum: gateway.account }, headers);
  return easypaisaSettlement(response, order, gateway.store, gateway.account);
}
