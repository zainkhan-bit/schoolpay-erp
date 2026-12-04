import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, date } from "@/lib/format";
import { roleConfig } from "@/lib/roles";
import { getSetting } from "@/lib/settings";
import { changePassword, saveProfile, signOutSession, toggleMfa } from "../actions";

export const metadata: Metadata = { title: "My account · School Pay" };
const ERR: Record<string, string> = {
  name: "Name must be 3–80 characters.", phone: "Enter a valid phone number.", current: "Your current password is incorrect.", mismatch: "The new passwords do not match.",
  same: "Choose a password you have not just used.", mfa_required: "Your school requires two-step verification for your role.",
};
const SAVED: Record<string, string> = { profile: "Profile saved.", password: "Password changed. Other devices have been signed out.", mfa: "Two-step verification updated.", session: "Device signed out." };

export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const user = await requireUser();
  const sp = await searchParams;
  const [u] = await sql<{ phone: string; locale: string; mfa_enabled: boolean; created_at: string; last_login_at: string | null }[]>`select phone, locale, mfa_enabled, created_at::text, last_login_at::text from users where id = ${user.id}`;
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
          <div className="flex items-center gap-4"><Avatar name={user.name} size={64} tone="brand" /><div><p className="text-[18px] font-bold text-ink">{user.name}</p><p className="text-[12px] text-muted">{roleConfig[user.role].label}{user.schoolName ? ` · ${user.schoolName}` : ""} · {user.email}</p><p className="text-[11px] text-muted">Member since {date(u.created_at)}{u.last_login_at ? ` · last sign-in ${ago(u.last_login_at)}` : ""}</p></div></div>
          <form action={saveProfile} className="mt-6 grid gap-4 sm:grid-cols-2">
            <FormField label="Full name" name="name"><Input id="name" name="name" defaultValue={user.name} required /></FormField>
            <FormField label="Phone" name="phone"><Input id="phone" name="phone" defaultValue={u.phone} placeholder="+92 300 1234567" /></FormField>
            <FormField label="Language" name="locale"><Select id="locale" name="locale" defaultValue={u.locale}><option value="en">English</option><option value="ur">اردو (Urdu)</option></Select></FormField>
            <div className="flex items-end justify-end"><Button>Save profile</Button></div>
          </form>
        </Card>
        <Card className="p-6" id="password">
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
          <form action={toggleMfa} className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-12 bg-canvas p-4">
            <label className="flex items-center gap-2 text-[13px] font-bold text-ink"><input type="checkbox" name="mfa" defaultChecked={u.mfa_enabled || mfaForced} disabled={mfaForced} /> Ask for a one-time code when I sign in {mfaForced && <Badge tone="blue">Required by school</Badge>}</label>
            {!mfaForced && <Button size="sm" variant="secondary">Update</Button>}
          </form>
          <ul className="mt-4 divide-y divide-line">
            {sessions.map((s, i) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-3 text-[12px]">
                <div><p className="font-bold text-ink">{device(s.user_agent)} {i === 0 && <Badge tone="mint">Most recent</Badge>}</p><p className="text-muted">{s.ip || "Local network"} · active {ago(s.last_seen_at)}</p></div>
                {i > 0 && <form action={signOutSession.bind(null, s.id)}><Button size="sm" variant="secondary">Sign out</Button></form>}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
