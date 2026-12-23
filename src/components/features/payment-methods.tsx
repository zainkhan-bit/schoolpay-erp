import { Badge } from "@/components/ui/badge";
import { FormField, Input } from "@/components/ui/form";
import { plain, type Say } from "@/lib/family-language";
import type { AccountDetails } from "@/lib/payment-accounts-core";

/** What a family sees of a payment method. Built on the server from an account, without anything a family shouldn't see. */
export type MethodChoice = { value: string; name: string; note: string; kind: string; environment: string; trouble: boolean; needsMobile: boolean };

const HOW: Record<string, string> = {
  bank: "Transfer from your bank, then send us the transaction reference. The accounts office checks it before your receipt is issued.",
  wallet: "Send the money from your wallet app, then send us the transaction reference. The accounts office checks it before your receipt is issued.",
  JazzCash: "You pay on JazzCash’s own page. This school never sees your card or wallet details. Your receipt is issued as soon as JazzCash confirms.",
  Easypaisa: "You approve the payment in your Easypaisa app. Your receipt is issued as soon as Easypaisa confirms.",
};

/** The list of methods, shared by the checkout and the staff preview so both always show the same thing. */
export function MethodList({ choices, preview = false, t = plain }: { choices: MethodChoice[]; preview?: boolean; t?: Say }) {
  return (
    <fieldset>
      <legend className="mb-[6px] text-[10px] font-bold text-muted uppercase">{t("Payment method")}</legend>
      <div className="space-y-3">
        {choices.map((c, i) => (
          <div key={c.value} className="group rounded-12 border border-line bg-paper p-4 has-[:checked]:border-brand has-[:checked]:bg-mint/40">
            <label className="flex cursor-pointer items-start gap-3">
              <input type="radio" name={preview ? "preview_gateway" : "gateway"} value={c.value} defaultChecked={i === 0} required className="mt-[3px]" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2 text-[14px] font-bold text-ink">
                  {c.name}{c.note && <span className="font-normal text-muted">{c.note}</span>}
                  {i === 0 && choices.length > 1 && <Badge tone="mint">{t("Preferred by the school")}</Badge>}
                  {c.trouble && <Badge tone="amber">{t("Not answering right now")}</Badge>}
                  {c.environment === "demo" && <Badge tone="gray">{t("Demo")}</Badge>}
                  {c.environment === "sandbox" && <Badge tone="blue">{t("Sandbox")}</Badge>}
                </span>
                <span className="mt-1 block text-[12px] text-muted">{c.kind === "checkout" ? t(HOW[c.name.split(" ")[0]] ?? "You pay on the provider’s page.") : t(HOW[c.kind])}</span>
              </span>
            </label>
            {c.needsMobile && <div className="mt-3 hidden max-w-[280px] ps-7 group-has-[:checked]:block">
              <FormField label={t("Easypaisa mobile number")} name={preview ? "preview_mobile" : "mobile"} hint={t("You approve the payment on this phone")}><Input id={preview ? "preview_mobile" : "mobile"} name={preview ? "preview_mobile" : "mobile"} type="tel" autoComplete="off" pattern="03[0-9]{9}" placeholder="03XXXXXXXXX" /></FormField>
            </div>}
          </div>
        ))}
      </div>
    </fieldset>
  );
}

/** Where to send a transfer. Families and the staff preview see the same card. */
export function ReceivingAccount({ kind, provider, details: d, amount, invoice, t = plain }: { t?: Say; kind: string; provider: string; details: AccountDetails; amount: string; invoice: string }) {
  const rows: [string, string | undefined][] = [
    [kind === "bank" ? t("Bank") : t("Wallet"), kind === "bank" ? d.bank : provider], [t("Account title"), d.title], [kind === "wallet" ? t("Wallet number") : /^PK/.test(d.number ?? "") ? "IBAN" : t("Account number"), d.number],
    [t("Exact amount"), amount], [t("Write in the transfer note"), invoice],
  ];
  return (
    <div className="space-y-4">
      <dl className="space-y-2 rounded-12 bg-canvas p-4 text-[13px]">
        {rows.map(([k, v]) => <div key={k} className="flex flex-wrap justify-between gap-x-4"><dt className="text-muted">{k}</dt><dd className="font-bold break-all text-ink select-all">{v || "—"}</dd></div>)}
      </dl>
      {d.instructions && <p className="text-[13px] whitespace-pre-line text-ink">{d.instructions}</p>}
    </div>
  );
}
