import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { saveIdentitySettings } from "@/lib/actions/identity";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { defaultDomain, formatIdentity } from "@/lib/identity-core";
import { num } from "@/lib/format";
import { SettingsTabs } from "../tabs";
import { SectionSlips } from "./section-slips";

export const metadata: Metadata = { title: "IDs & school email · School Pay" };

const ERR: Record<string, string> = {
  domain: "Enter a domain like cedar.edu.pk (no http:// and no @).",
  reserved: "schoolpay.pk addresses are assigned automatically; leave the field empty to use them.",
  domain_taken: "Another school already uses that domain.",
  format: "Use letters, digits and - / _ . with exactly one {SEQ} (or {SEQ:5}); {YYYY} and {YY} are optional.",
};

export default async function IdentitySettingsPage({ searchParams }: PageProps<"/admin/settings/identity">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const [[school], [fmt], [stats], sections] = await Promise.all([
    sql<{ slug: string; email_domain: string | null; verified: boolean }[]>`select slug, email_domain, email_domain_verified_at is not null as verified from schools where id = ${user.schoolId}`,
    sql<{ format: string | null; next: number }[]>`
      select (select value->>'admissionFormat' from school_settings where school_id = ${user.schoolId} and key = 'identity') as format,
        coalesce((select last_value from identity_counters where school_id = ${user.schoolId} and kind = 'admission'), 0) + 1 as next`,
    sql<{ students: number; with_account: number; active_accounts: number; addresses: number }[]>`
      select count(*) filter (where s.status = 'active')::int as students,
        count(*) filter (where s.status = 'active' and s.user_id is not null)::int as with_account,
        count(*) filter (where s.status = 'active' and u.status = 'active')::int as active_accounts,
        (select count(*) from user_identities where school_id = ${user.schoolId})::int as addresses
      from students s left join users u on u.id = s.user_id where s.school_id = ${user.schoolId}`,
    sql<{ id: number; label: string }[]>`select se.id, c.name || ' ' || se.name as label from sections se join classes c on c.id = se.class_id where c.school_id = ${user.schoolId} order by c.grade_level, se.name`,
  ]);
  const domain = school.email_domain || defaultDomain(school.slug);
  const format = fmt.format || "ADM-{SEQ}";
  return (
    <>
      <PageHeader title="IDs & school email" subtitle="Permanent student IDs, admission numbers and institutional sign-in addresses" />
      <SettingsTabs current="identity" />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Saved. New admissions and new accounts use these settings; existing IDs and addresses never change.</Notice></div>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <CardHeader title="How identities work" />
          <ul className="mt-3 flex list-disc flex-col gap-2 pl-5 text-[12px] text-ink">
            <li>Every student gets a <b>permanent SchoolPay ID</b> (8 digits with a check digit) at admission. It stays the same through promotions, section changes, re-admission and transfers between SchoolPay schools.</li>
            <li>Students sign in with that ID or <span className="font-mono">ID@students.{domain}</span>. Staff get <span className="font-mono">tch00012@staff.{domain}</span>, families <span className="font-mono">parent00012@parents.{domain}</span>.</li>
            <li>One parent account covers every child of the family. Addresses are never reused, even after an account is closed.</li>
            <li>These are <b>sign-in identities</b>, not mailboxes. Real mailboxes need your own email provider (Google Workspace or Microsoft 365) on your domain.</li>
          </ul>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-[12px]">
            <div className="rounded-xl bg-surface p-3"><dt className="text-muted">Active students</dt><dd className="text-[18px] font-bold text-ink">{num(stats.students)}</dd></div>
            <div className="rounded-xl bg-surface p-3"><dt className="text-muted">Student accounts activated</dt><dd className="text-[18px] font-bold text-ink">{num(stats.active_accounts)} <span className="text-[12px] font-normal text-muted">of {num(stats.with_account)} issued</span></dd></div>
          </dl>
        </Card>
        <Card className="p-5">
          <CardHeader title="Settings" />
          <form action={saveIdentitySettings} className="mt-4 flex flex-col gap-4">
            <FormField label="Institutional domain" name="email_domain" hint={school.email_domain ? (school.verified ? "(verified)" : "(not yet verified)") : `(empty uses ${defaultDomain(school.slug)})`}>
              <Input id="email_domain" name="email_domain" defaultValue={school.email_domain ?? ""} placeholder="cedar.edu.pk" />
            </FormField>
            <FormField label="Admission number format" name="admission_format" hint="{SEQ}, {SEQ:5}, {YYYY}, {YY}">
              <Input id="admission_format" name="admission_format" defaultValue={format} />
            </FormField>
            <p className="text-[11px] text-muted">Next admission number: <span className="font-mono font-semibold text-ink">{formatIdentity(format, fmt.next)}</span></p>
            <SubmitButton>Save identity settings</SubmitButton>
          </form>
        </Card>
      </div>
      <SectionSlips sections={sections} />
    </>
  );
}
