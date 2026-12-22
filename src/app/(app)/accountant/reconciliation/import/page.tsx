import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { translate } from "@/lib/i18n";
import { requireSchoolUser } from "@/lib/auth";
import { StatementForm } from "./form";

export default async function ImportStatement() {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  return <>
    <PageHeader title="Import bank statement" actions={<ButtonLink href="/accountant/reconciliation" variant="secondary">{translate(user.locale, "Back to reconciliation")}</ButtonLink>} />
    <Card className="space-y-4 p-6">
      <p>{user.locale === "ur" ? <>دو کالم والی سی ایس وی فائل اپ لوڈ کریں <bdi><code>reference,amount</code></bdi>۔ پاکستانی روپے میں صرف مثبت وصولیاں شامل کریں اور تصدیق سے پہلے نتائج دیکھیں۔ گیٹ وے کی سیٹلمنٹ رپورٹ کے لیے <bdi><code>fee</code></bdi> اور <bdi><code>settled_on</code></bdi> کے کالم بھی شامل کر سکتے ہیں۔</> : <>Upload a CSV with <code>reference,amount</code> columns. Include positive PKR credits only. Review the matches before posting. For a gateway’s settlement report you can add <code>fee</code> and <code>settled_on</code> (like 2026-01-31) columns; the reference may be the provider’s or the payment reference shown to the family.</>}</p>
      <StatementForm locale={user.locale} />
    </Card>
  </>;
}
