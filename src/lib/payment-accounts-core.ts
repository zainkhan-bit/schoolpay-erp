import { JAZZCASH_METHODS } from "./gateways/jazzcash";
import { maskId } from "./gateways/types";

/** Payment methods a school sets up for itself. Pure rules, shared by the setup pages, the checkout and the unit tests. */
export type AccountKind = "bank" | "wallet" | "checkout";
export type Environment = "manual" | "demo" | "sandbox" | "live";
export type AccountDetails = { bank?: string; title?: string; number?: string; instructions?: string; channels?: string[]; platform?: string; account?: string; saved?: string[] };
export type Account = {
  id: number; school_id: number; kind: AccountKind; provider: string; environment: Environment; label: string; details: AccountDetails; merchant_id: string; secrets: string | null;
  state: "draft" | "enabled" | "disabled" | "archived"; check_state: "none" | "ok" | "error"; check_message: string; checked_at: string | null; callbacks_confirmed_at: string | null;
  priority: number; trouble: boolean; replaces_id: number | null; version: string;
};

export const CATALOGUE = [
  { key: "bank", kind: "bank", provider: "Bank", group: "Manual transfer", name: "Bank Transfer", text: "Families transfer to the school’s bank account. An accountant checks each transfer against the bank record." },
  { key: "jazzcash-wallet", kind: "wallet", provider: "JazzCash", group: "Manual transfer", name: "JazzCash Wallet Transfer", text: "Families send money to the school’s JazzCash number. An accountant checks each transfer against the wallet record." },
  { key: "easypaisa-wallet", kind: "wallet", provider: "Easypaisa", group: "Manual transfer", name: "Easypaisa Wallet Transfer", text: "Families send money to the school’s Easypaisa number. An accountant checks each transfer against the wallet record." },
  { key: "jazzcash-checkout", kind: "checkout", provider: "JazzCash", group: "Automatic checkout", name: "JazzCash Checkout", text: "Families pay on JazzCash’s page by wallet or card. JazzCash confirms the payment. Needs a JazzCash merchant account." },
  { key: "easypaisa-checkout", kind: "checkout", provider: "Easypaisa", group: "Automatic checkout", name: "Easypaisa Checkout", text: "Families approve the payment in the Easypaisa app. Easypaisa confirms it. Needs an Easypaisa merchant account." },
] as const;

/** The same words everywhere, so staff always know whether a person or the provider confirms the money. */
export const methodName = (a: Pick<Account, "kind" | "provider" | "label">) =>
  CATALOGUE.find((c) => c.kind === a.kind && c.provider === a.provider)?.name ?? a.label;
export const accountNumber = (a: Pick<Account, "kind" | "details" | "merchant_id">) => (a.kind === "checkout" ? a.merchant_id : a.details.number ?? "");
/** Name of an account for staff, with its number masked. */
export const accountLabel = (a: Pick<Account, "kind" | "provider" | "label" | "details" | "merchant_id">) => {
  const number = accountNumber(a);
  return [a.label || a.details.bank || methodName(a), number && (a.kind === "checkout" ? maskId(number) : `••${number.replace(/\W/g, "").slice(-4)}`)].filter(Boolean).join(" · ");
};

/** ISO 13616 check: move the first four characters to the end, turn letters into numbers, and the remainder by 97 must be 1. */
export function validIban(value: string) {
  if (!/^PK\d{2}[A-Z]{4}[A-Z0-9]{16}$/.test(value)) return false;
  let rest = 0;
  for (const c of value.slice(4) + value.slice(0, 4)) for (const d of String(parseInt(c, 36))) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}
export const cleanNumber = (value: string) => { const v = value.trim().toUpperCase(); return /^PK/.test(v) ? v.replace(/[\s-]/g, "") : v.replace(/\s+/g, " "); };

/** Secret fields of each provider, and whether the provider can work without them. */
export const SECRET_FIELDS: Record<string, { key: string; label: string; optional?: boolean; hint?: string }[]> = {
  JazzCash: [{ key: "password", label: "Password" }, { key: "salt", label: "Integrity salt", hint: "Also called hash key" }, { key: "mpin", label: "Merchant MPIN", optional: true, hint: "Only for refunds from School Pay" }],
  Easypaisa: [{ key: "username", label: "API username" }, { key: "password", label: "API password" }],
};

/** What still has to be filled in or corrected, by field. An empty result means the details are complete. */
export function accountErrors(a: Pick<Account, "kind" | "provider" | "environment" | "label" | "details" | "merchant_id">): Record<string, string> {
  const e: Record<string, string> = {}, d = a.details;
  if (a.kind !== "checkout") {
    if (a.kind === "bank" && (d.bank ?? "").length < 2) e.bank = "Enter the bank’s name.";
    if ((d.title ?? "").length < 3) e.title = "Enter the account title as the bank or wallet shows it.";
    const n = d.number ?? "";
    if (a.kind === "wallet") { if (!/^03\d{9}$/.test(n)) e.number = "Enter the 11-digit wallet number, starting with 03."; }
    else if (/^PK/.test(n)) { if (!validIban(n)) e.number = "This IBAN is not valid. Copy all 24 characters from the bank’s statement or app."; }
    else if (!/^\d[\d -]{4,28}\d$/.test(n)) e.number = "Enter the account number, or the IBAN starting with PK.";
    if ((d.instructions ?? "").length < 10) e.instructions = "Tell families how to pay, in at least 10 characters.";
    return e;
  }
  if (!/^[A-Za-z0-9_.-]{2,40}$/.test(a.merchant_id)) e.merchant_id = a.provider === "Easypaisa" ? "Enter the store ID from Easypaisa." : "Enter the merchant ID from the provider.";
  if (a.environment === "demo") return e;
  for (const f of SECRET_FIELDS[a.provider] ?? []) if (!f.optional && !d.saved?.includes(f.key)) e[f.key] = `Enter the ${f.label.toLowerCase()}.`;
  if (a.provider === "JazzCash" && !d.channels?.some((c) => c in JAZZCASH_METHODS)) e.channels = "Tick the channels in the merchant agreement.";
  if (a.provider === "Easypaisa" && !/^\d{4,20}$/.test(d.account ?? "")) e.account = "Enter the Easypaisa merchant account number.";
  return e;
}

export type Tone = "mint" | "amber" | "coral" | "blue" | "gray";
/** One clear status for the list and the setup steps. */
export function accountStatus(a: Account): { label: string; tone: Tone } {
  if (a.state === "archived") return { label: "Replaced", tone: "gray" };
  if (a.check_state === "error") return { label: "Connection error", tone: "coral" };
  if (a.state === "enabled") return { label: "Enabled", tone: "mint" };
  if (a.state === "disabled") return { label: "Disabled", tone: "gray" };
  if (Object.keys(accountErrors(a)).length || a.check_state !== "ok") return { label: "Setup required", tone: "amber" };
  return a.environment === "sandbox" ? { label: "Ready in sandbox", tone: "blue" } : { label: "Ready to enable", tone: "blue" };
}

/** Checkout order: the school's own order, with accounts whose provider isn't answering moved behind the rest. */
export const inCheckoutOrder = <T extends Pick<Account, "priority" | "trouble" | "id">>(list: T[]) =>
  [...list].sort((x, y) => Number(x.trouble) - Number(y.trouble) || x.priority - y.priority || x.id - y.id);

/** Transfer references are compared without spaces, dashes and case, the ways the same one gets typed twice. */
export const transferKey = (reference: string) => reference.toUpperCase().replace(/[^A-Z0-9]/g, "");
