import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/shell/page-header";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, date } from "@/lib/format";
import { roleConfig } from "@/lib/roles";
import { getSetting } from "@/lib/settings";
import { mailEnabled } from "@/lib/mailer";
import { accountEmails, contactEmail } from "@/lib/personal-email";
import { EmailForm, PendingEmail } from "@/components/features/email-address";
import { PasswordConfirmForm } from "./security-forms";
import { signOutOtherDevices } from "./security-actions";
import { changePassword, saveProfile, signOutSession, toggleMfa } from "../actions";

export const metadata: Metadata = { title: "My account · School Pay" };
const ERR: Record<string, string> = {
  name: "Name must be 3–80 characters.", phone: "Enter a valid phone number.", current: "Your current password is incorrect.", mismatch: "The new passwords do not match.",
  same: "Choose a password you have not just used.", mfa_required: "Your school requires two-step verification for your role.",
  mfa_email: "Verify a personal email first, so the codes have somewhere to go.",
};
const SAVED: Record<string, string> = { profile: "Profile saved.", password: "Password changed. Other devices have been signed out.", mfa: "Two-step verification updated.", session: "Device signed out.", others: "All other devices have been signed out.", email: "Personal email verified. You can use it to reset your password.", email_cancelled: "That address was removed." };

function Row({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3">
      <dt className="min-w-0"><span className="block font-bold text-ink">{label}</span>{note && <span className="block text-[11px] text-muted">{note}</span>}</dt>
      <dd className="min-w-0 break-all text-ink">{children}</dd>
    </div>
  );
}

export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const user = await requireUser();
  const sp = await searchParams;
  const [u] = await sql<{ phone: string; locale: string; mfa_enabled: boolean; totp: boolean; backups: number; created_at: string; last_login_at: string | null }[]>`select phone, locale, mfa_enabled, totp_enabled_at is not null as totp, (select count(*) from backup_codes b where b.user_id = users.id and b.used_at is null)::int as backups, created_at::text, last_login_at::text from users where id = ${user.id}`;
  const [emails, codesTo] = await Promise.all([accountEmails(user.id), contactEmail(user.id)]);
  const mailOn = mailEnabled();
  const sessions = await sql<{ id: string; user_agent: string; ip: string; last_seen_at: string }[]>`select id, user_agent, ip, last_seen_at::text from sessions where user_id = ${user.id} and expires_at > now() order by last_seen_at desc`;
  const sec = user.schoolId ? await getSetting(user.schoolId, "security") : null;
  const mfaForced = Boolean(sec?.mfaRequiredRoles.includes(user.role));
  const err = typeof sp.error === "string" ? (sp.error === "weak" ? `Use at least ${sp.min ?? 10} characters with letters and numbers.` : ERR[sp.error]) : null;
  const device = (ua: string) => (/iPhone|Android/.test(ua) ? "Phone" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows PC" : "Browser");
  return (
    <>
      <PageHeader title="My account" subtitle="Profile, password and signed-in devices" />
      {err && <div className="mb-4"><Notice tone="coral">{err}</Notice></div>}
      {typeof sp.saved === "string" && <div className="mb-4"><Notice>{SAVED[sp.saved] ?? "Saved."}</Notice></div>}
      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="p-6">
          <div className="flex items-center gap-4"><Avatar name={user.name} size={64} tone="brand" /><div><p className="text-[18px] font-bold text-ink">{user.name}</p><p className="text-[12px] text-muted">{roleConfig[user.role].label}{user.schoolName ? ` · ${user.schoolName}` : ""}</p><p className="text-[11px] text-muted">Member since {date(u.created_at)}{u.last_login_at ? ` · last sign-in ${ago(u.last_login_at)}` : ""}</p></div></div>
          <form action={saveProfile} className="mt-6 grid gap-4 sm:grid-cols-2">
            <FormField label="Full name" name="name"><Input id="name" name="name" defaultValue={user.name} required /></FormField>
            <FormField label="Phone" name="phone"><Input id="phone" name="phone" defaultValue={u.phone} placeholder="+92 300 1234567" /></FormField>
            <FormField label="Language" name="locale"><Select id="locale" name="locale" defaultValue={u.locale}><option value="en">English</option><option value="ur">اردو (Urdu)</option></Select></FormField>
            <div className="flex items-end justify-end"><Button>Save profile</Button></div>
          </form>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-12 bg-canvas p-4">
            <div><p className="text-[13px] font-bold text-ink">Alerts outside the app</p><p className="text-[12px] text-muted">Choose which updates reach you outside the app</p></div>
            <ButtonLink href="/account/notifications" size="sm" variant="secondary">Alert settings</ButtonLink>
          </div>
        </Card>
        <Card className="p-6" id="email">
          <CardHeader title="Sign-in and personal email" subtitle="What you sign in with, and where a password reset reaches you" />
          <dl className="mt-4 divide-y divide-line text-[12px]" data-testid="account-emails">
            {emails.studentId && <Row label="SchoolPay ID"><span className="font-mono">{emails.studentId}</span></Row>}
            {emails.schoolAddresses.map((a) => <Row key={a} label="School login ID" note="For signing in. It is not a mailbox."><span className="font-mono">{a}</span></Row>)}
            {emails.signInEmail && emails.signInEmail !== emails.personal && <Row label="Sign-in email" note="You can sign in with it. It can’t reset your password until you verify it below."><span>{emails.signInEmail}</span></Row>}
            <Row label="Personal email" note={emails.personal ? "Resets a forgotten password. You can sign in with it too." : "Without one, only your guardian or school can help you back in."}>
              {emails.personal ? <><span>{emails.personal}</span> <Badge tone="mint">Verified</Badge></> : emails.personalPending ? <Badge tone="amber">Not verified yet</Badge> : <Badge tone="gray">Not added</Badge>}
            </Row>
            {emails.personalPending && <Row label={emails.personal ? "New personal email" : "Waiting"} note={emails.personal ? `${emails.personal} stays in use until you confirm this one.` : undefined}><span>{emails.personalPending}</span> <Badge tone="amber">Waiting for confirmation</Badge></Row>}
          </dl>
          {emails.personalPending && <PendingEmail kind="personal" />}
          <EmailForm kind="personal" label="Personal email" summary={emails.personal || emails.personalPending ? "Use a different address" : "Add a personal email"} open={!emails.personal && !emails.personalPending} placeholder="name@example.com" />
        </Card>
        <Card className="p-6 xl:col-span-2" id="password">
          <CardHeader title="Change password" subtitle={`At least ${sec?.passwordMinLength ?? 10} characters, with letters and numbers`} />
          <form action={changePassword} className="mt-4 grid gap-4">
            <FormField label="Current password" name="current"><Input id="current" name="current" type="password" autoComplete="current-password" required /></FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="New password" name="next"><Input id="next" name="next" type="password" autoComplete="new-password" required /></FormField>
              <FormField label="Confirm new password" name="confirm"><Input id="confirm" name="confirm" type="password" autoComplete="new-password" required /></FormField>
            </div>
            <div className="flex justify-end"><Button>Change password</Button></div>
          </form>
        </Card>
        <Card className="p-6 xl:col-span-2" id="security">
          <CardHeader title="Sign-in security" subtitle="Two-step verification and devices signed in to your account" />
          {!mailOn && <p className="mt-3 text-[11px] text-muted">Email is in demo mode on this server, so email codes are shown on screen at sign-in.</p>}
          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <div className="rounded-12 bg-canvas p-4">
              <p className="flex items-center justify-between gap-2 text-[13px] font-bold text-ink">Authenticator app <Badge tone={u.totp ? "mint" : "gray"}>{u.totp ? "On" : "Off"}</Badge></p>
              <p className="mt-1 text-[12px] text-muted">Codes from Google or Microsoft Authenticator. The strongest option.</p>
              <div className="mt-3">
                {u.totp ? <details><summary className="text-[12px] font-bold text-brand">Turn off</summary><div className="mt-3"><PasswordConfirmForm kind="disable" /></div></details>
                  : <ButtonLink href="/account/authenticator" size="sm">Set up</ButtonLink>}
              </div>
            </div>
            <form action={toggleMfa} className="rounded-12 bg-canvas p-4">
              <p className="flex items-center justify-between gap-2 text-[13px] font-bold text-ink">Email code <Badge tone={u.mfa_enabled || mfaForced ? "mint" : "gray"}>{u.mfa_enabled || mfaForced ? "On" : "Off"}</Badge></p>
              <label className="mt-1 flex items-start gap-2 text-[12px] text-muted"><input type="checkbox" name="mfa" className="mt-[2px]" defaultChecked={u.mfa_enabled || mfaForced} disabled={mfaForced || u.totp} /> Ask for a one-time code {codesTo ? <>sent to <span className="break-all">{codesTo}</span></> : "by email"} when I sign in</label>
              {mfaForced && <p className="mt-2"><Badge tone="blue">Required by school</Badge></p>}
              {!mfaForced && !u.totp && <div className="mt-3"><Button size="sm" variant="secondary">Update</Button></div>}
              {u.totp && <p className="mt-2 text-[11px] text-muted">Always available as a fallback while the app is on.</p>}
            </form>
            <div className="rounded-12 bg-canvas p-4">
              <p className="flex items-center justify-between gap-2 text-[13px] font-bold text-ink">Backup codes <Badge tone={u.backups > 2 ? "mint" : u.totp ? "amber" : "gray"}>{u.totp ? `${u.backups} left` : "None"}</Badge></p>
              <p className="mt-1 text-[12px] text-muted">One-time codes for when you do not have your phone.</p>
              {u.totp && <details className="mt-3"><summary className="text-[12px] font-bold text-brand">Make new codes</summary><div className="mt-3"><PasswordConfirmForm kind="regenerate" /></div></details>}
            </div>
          </div>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] font-bold text-ink">Signed-in devices</p>
            {sessions.length > 1 && <form action={signOutOtherDevices}><Button size="sm" variant="secondary">Sign out all other devices</Button></form>}
          </div>
          <ul className="mt-2 divide-y divide-line">
            {sessions.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-3 text-[12px]">
                <div><p className="font-bold text-ink">{device(s.user_agent)} {s.id === user.sessionId && <Badge tone="mint">This device</Badge>}</p><p className="text-muted">{s.ip || "Local network"} · active {ago(s.last_seen_at)}</p></div>
                {s.id !== user.sessionId && <form action={signOutSession.bind(null, s.id)}><Button size="sm" variant="secondary">Sign out</Button></form>}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
