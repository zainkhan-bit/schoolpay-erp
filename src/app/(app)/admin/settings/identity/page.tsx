import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { domainRecord, MAILBOX_PROVIDERS } from "@/lib/school-domain";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { checkDomain, saveIdentitySettings, saveMailboxes } from "@/lib/actions/identity";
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

const MAILBOX: Record<string, ["mint" | "amber" | "coral", string]> = {
  saved: ["mint", "Saved."], yes: ["mint", "The record was found. Your domain is verified."],
  no: ["amber", "The record is not there yet. Check the text, wait a little and try again."], unreachable: ["amber", "The domain’s name servers did not answer. Try again in a few minutes."],
  no_domain: ["coral", "Enter your own domain first."], limit: ["coral", "Too many checks. Try again in an hour."],
};

export default async function IdentitySettingsPage({ searchParams }: PageProps<"/admin/settings/identity">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const [[school], [fmt], [stats], sections] = await Promise.all([
    sql<{ slug: string; email_domain: string | null; verified: boolean; mailbox_provider: string | null; domain_token: string }[]>`select slug, email_domain, mailbox_provider, domain_token, email_domain_verified_at is not null as verified from schools where id = ${user.schoolId}`,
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
      <Card className="mt-4 p-5" id="mailboxes">
        <CardHeader title="School mailboxes (optional)" subtitle="Only for schools that already have email on their own domain. Accounts, IDs and sign-in work without this."
          action={<Badge tone={!school.mailbox_provider ? "gray" : school.verified ? "mint" : "amber"}>{!school.mailbox_provider ? "Not used" : school.verified ? "Domain verified" : "Domain not verified"}</Badge>} />
        {typeof sp.mailboxes === "string" && MAILBOX[sp.mailboxes] && <div className="mt-4"><Notice tone={MAILBOX[sp.mailboxes][0]}>{MAILBOX[sp.mailboxes][1]}</Notice></div>}
        <div className="mt-4 grid gap-6 lg:grid-cols-2">
          <div className="flex flex-col gap-3 text-[12px] text-ink">
            <p>A <b>school login ID</b> such as <span className="font-mono">tch00012@staff.{domain}</span> is only a name to sign in with. Email sent to it goes nowhere.</p>
            <p>A <b>school mailbox</b> is real email that your provider runs. When your domain is verified, each person can add their mailbox in Alert settings, confirm it with a link, and get alerts there. School Pay does not create mailboxes, read them, or pay for them.</p>
            <form action={saveMailboxes} className="flex flex-wrap items-end gap-3">
              <FormField label="Who runs your school’s email?" name="provider" className="min-w-52 flex-1"><Select id="provider" name="provider" defaultValue={school.mailbox_provider ?? ""}><option value="">No school mailboxes</option>{Object.entries(MAILBOX_PROVIDERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></FormField>
              <SubmitButton variant="secondary">Save</SubmitButton>
            </form>
          </div>
          {school.mailbox_provider && (
            <div className="rounded-12 bg-canvas p-4 text-[12px] text-ink">
              {!school.email_domain ? <p>First enter your own domain under Settings above, for example cedar.edu.pk.</p> : school.verified ? <p><b>{school.email_domain}</b> is verified. People can now add a mailbox on this domain.</p> : (
                <div className="flex flex-col gap-3">
                  <p>Add this TXT record to <b>{school.email_domain}</b> where you manage the domain, then check it. New records can take up to an hour to appear.</p>
                  <p className="rounded-12 border border-line bg-paper p-3 font-mono break-all" data-testid="domain-record">{domainRecord(school.domain_token)}</p>
                  <form action={checkDomain}><SubmitButton size="sm" pendingText="Checking…">Check the record</SubmitButton></form>
                </div>
              )}
            </div>
          )}
        </div>
      </Card>
      <SectionSlips sections={sections} />
    </>
  );
}
