import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { saveLanguage } from "@/lib/actions/account";
import { requireUser } from "@/lib/auth";
import { translate } from "@/lib/i18n";

export const metadata: Metadata = { title: "Language preferences · School Pay" };

export default async function LanguagePage({ searchParams }: PageProps<"/account/language">) {
  const user = await requireUser();
  const sp = await searchParams;
  const t = (label: string) => translate(user.locale, label);
  const options = [
    { value: "en", label: "English", note: "Left to right" },
    { value: "ur", label: "اردو · Urdu", note: "Right to left. Menus and headings switch to Urdu." },
  ];
  return (
    <>
      <PageHeader title="Choose your language" subtitle="Applies to your own workspace only. Text direction follows the language you pick." />
      {sp.saved && <div className="mb-4"><Notice>{t("Language preference saved.")}</Notice></div>}
      <Card className="max-w-[640px] p-6">
        <CardHeader title={t("Language")} subtitle={t("Official documents keep the school’s default language")} />
        <form action={saveLanguage} className="mt-4 space-y-3">
          {options.map((o) => (
            <label key={o.value} className="flex cursor-pointer items-start gap-3 rounded-12 border border-line p-4 has-[:checked]:border-brand has-[:checked]:bg-mint/40">
              <input type="radio" name="locale" value={o.value} defaultChecked={user.locale === o.value} className="mt-1" />
              <span><span className="block text-[14px] font-bold text-ink">{o.label}</span><span className="text-[12px] text-muted">{t(o.note)}</span></span>
            </label>
          ))}
          <div className="flex gap-3 pt-2"><SubmitButton>{t("Save preference")}</SubmitButton><ButtonLink href="/account" variant="secondary">{t("Cancel")}</ButtonLink></div>
        </form>
      </Card>
    </>
  );
}
