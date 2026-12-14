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
      <p>{user.locale === "ur" ? <>دو کالم والی سی ایس وی فائل اپ لوڈ کریں <bdi><code>reference,amount</code></bdi>۔ پاکستانی روپے میں صرف مثبت وصولیاں شامل کریں اور تصدیق سے پہلے نتائج دیکھیں۔</> : <>Upload a CSV with <code>reference,amount</code> columns. Include positive PKR credits only. Review the matches before posting.</>}</p>
      <StatementForm locale={user.locale} />
    </Card>
  </>;
}
