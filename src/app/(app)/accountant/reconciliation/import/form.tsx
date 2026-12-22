"use client";

import { useActionState } from "react";
import { translate } from "@/lib/i18n";
import { SubmitButton } from "@/components/ui/submit";
import { reviewStatement } from "./actions";

const results: Record<string, string> = { ready: "Ready to match", matched: "Already matched", ambiguous: "Multiple payments match", unmatched: "No exact match" };
const errors: Record<string, string> = { file: "Choose a CSV file of up to 128 KB.", duplicate: "Remove duplicate reference and amount pairs.", rows: "Include 1 to 1,000 statement entries.", header: "Use the header reference,amount and, for a settlement report, fee and settled_on." };

export function StatementForm({ locale }: { locale: string }) {
  const t = (label: string) => translate(locale, label);
  const [state, action] = useActionState(reviewStatement, {});
  return <>
    <form action={action} className="space-y-3">
      <label className="block">{t("Statement CSV")} <input name="statement" type="file" accept=".csv,text/csv" required /></label>
      <SubmitButton>{t("Preview matches")}</SubmitButton>
    </form>
    <div aria-live="polite" className="mt-4">
      {state.error && <p role="alert">{t(errors[state.error] ?? "Check that every row has a reference and a positive PKR amount with up to two decimal places, a fee below the amount and dates like 2026-01-31.")}</p>}
      {state.posted != null && <p>{locale === "ur" ? `${state.posted} ادائیگیوں کی مطابقت کی تصدیق ہو گئی۔` : `${state.posted} payments marked as matched.`}</p>}
    </div>
    {state.rows && <div className="mt-4 space-y-4">
      <table className="w-full text-start">
        <thead><tr><th scope="col">{t("Reference")}</th><th scope="col">{t("Amount (PKR)")}</th><th scope="col">{t("Result")}</th></tr></thead>
        <tbody>{state.rows.map(row => <tr key={JSON.stringify([row.reference, row.amount])}>
          <td><bdi>{row.reference}</bdi></td><td><bdi>{row.amount}</bdi></td><td>{t(results[row.outcome])}</td>
        </tr>)}</tbody>
      </table>
      {state.rows.some(row => row.outcome === "ready") && <form action={action}>
        <input type="hidden" name="confirm" value="yes" />
        <input type="hidden" name="source" value={state.source} />
        <SubmitButton>{t("Reconcile exact matches")}</SubmitButton>
      </form>}
    </div>}
  </>;
}
