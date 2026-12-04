import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getSetting } from "@/lib/settings";
import { saveLocalization } from "../actions";
import { SettingsTabs } from "../tabs";

export const metadata: Metadata = { title: "Localization · School Pay" };

const LABELS: [string, string][] = [["Students", "طلبہ"], ["Attendance", "حاضری"], ["Fees & receipts", "فیس اور رسیدیں"], ["Results", "نتائج"], ["Due date", "آخری تاریخ"], ["Pay now", "ابھی ادائیگی کریں"]];
const LOCALE: Record<string, string> = { PKR: "en-PK", AED: "en-AE", SAR: "en-SA", USD: "en-US" };

function formatDate(d: Date, fmt: string, tz: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "2-digit", month: "short", year: "numeric" }).formatToParts(d).map((p) => [p.type, p.value]));
  const mm = new Intl.DateTimeFormat("en-GB", { timeZone: tz, month: "2-digit" }).format(d);
  return fmt === "DD/MM/YYYY" ? `${parts.day}/${mm}/${parts.year}` : fmt === "YYYY-MM-DD" ? `${parts.year}-${mm}-${parts.day}` : `${parts.day} ${parts.month} ${parts.year}`;
}

export default async function LocalizationPage({ searchParams }: PageProps<"/admin/settings/localization">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const l = await getSetting(user.schoolId, "localization");
  const [counts] = await sql<{ en: number; ur: number }[]>`select count(*) filter (where locale = 'en')::int as en, count(*) filter (where locale = 'ur')::int as ur from users where school_id = ${user.schoolId}`;
  const now = new Date();
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: l.timezone, hour: "2-digit", minute: "2-digit" }).format(now);
  const money = new Intl.NumberFormat(LOCALE[l.currency] ?? "en-PK", { style: "currency", currency: l.currency, maximumFractionDigits: 0 }).format(1234567);
  const rtl = l.direction === "rtl" || (l.direction === "auto" && l.alternate === "ur");
  return (
    <>
      <PageHeader title="Localization" subtitle="Language, direction, time zone and currency" />
      <SettingsTabs current="localization" />
      {sp.saved && <div className="mb-4"><Notice>Preferences saved.</Notice></div>}
      {sp.error && <div className="mb-4"><Notice tone="coral">{sp.error === "same" ? "The alternate language must differ from the main language." : "Choose a valid option for each field."}</Notice></div>}
      <form action={saveLocalization}>
        <BuilderLayout
          summary={[["English users", counts.en], ["Urdu users", counts.ur], ["Local time", time]]}
          steps={[{ label: "Preview translated labels", done: true }, { label: "Date format", done: true }, { label: "Number format", done: true }, { label: "Apply per user", done: counts.ur > 0 }]}
          actions={<><ButtonLink href="/admin/settings" variant="secondary">Cancel</ButtonLink><SubmitButton>Save preferences</SubmitButton></>}
          preview={
            <Card className="p-6">
              <CardHeader title="Preview" subtitle="How parents and staff will see labels and figures" />
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div className="rounded-12 border border-line p-4"><p className="mb-2 text-[11px] font-bold uppercase text-muted">English</p><ul className="space-y-1 text-[13px]">{LABELS.map(([en]) => <li key={en}>{en}</li>)}</ul></div>
                <div className="rounded-12 border border-line p-4" dir={rtl ? "rtl" : "ltr"} lang="ur"><p className="mb-2 text-[11px] font-bold uppercase text-muted">اردو</p><ul className="space-y-1 text-[14px]">{LABELS.map(([en, ur]) => <li key={en}>{ur}</li>)}</ul></div>
              </div>
              <dl className="mt-4 grid gap-2 text-[12px] sm:grid-cols-3">
                <div><dt className="text-muted">Date</dt><dd className="font-bold" data-testid="date-preview">{formatDate(now, l.dateFormat, l.timezone)}</dd></div>
                <div><dt className="text-muted">Amount</dt><dd className="font-bold" data-testid="money-preview">{money}</dd></div>
                <div><dt className="text-muted">Direction</dt><dd className="font-bold">{rtl ? "Right to left for Urdu" : "Left to right"}</dd></div>
              </dl>
            </Card>
          }
        >
          <Card className="p-6">
            <CardHeader title="Regional preferences" subtitle="School-wide defaults. Each user can change their own language in My account." />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Language" name="language"><Select id="language" name="language" defaultValue={l.default}><option value="en">English</option><option value="ur">Urdu</option></Select></FormField>
              <FormField label="Alternate" name="alternate"><Select id="alternate" name="alternate" defaultValue={l.alternate}><option value="ur">Urdu</option><option value="en">English</option><option value="none">None</option></Select></FormField>
              <FormField label="Direction" name="direction"><Select id="direction" name="direction" defaultValue={l.direction}><option value="auto">Auto RTL</option><option value="ltr">Always left to right</option><option value="rtl">Always right to left</option></Select></FormField>
              <FormField label="Timezone" name="timezone"><Select id="timezone" name="timezone" defaultValue={l.timezone}><option>Asia/Karachi</option><option>Asia/Dubai</option><option>Asia/Riyadh</option><option>UTC</option></Select></FormField>
              <FormField label="Currency" name="currency"><Select id="currency" name="currency" defaultValue={l.currency}><option>PKR</option><option>AED</option><option>SAR</option><option>USD</option></Select></FormField>
              <FormField label="Date format" name="date_format"><Select id="date_format" name="date_format" defaultValue={l.dateFormat}><option>DD MMM YYYY</option><option>DD/MM/YYYY</option><option>YYYY-MM-DD</option></Select></FormField>
              <label className="flex items-center gap-2 text-[12px] text-muted sm:col-span-2"><input type="checkbox" name="apply_all" /> Also set this language for every existing user</label>
            </div>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}
