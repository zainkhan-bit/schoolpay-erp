import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { RecoveryForm, RecoveryResult } from "@/components/features/recovery";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { DataTable } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import { resendInvite, setUserStatus } from "@/lib/actions/school";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { keptLink } from "@/lib/flash-link";
import { ago, date } from "@/lib/format";
import { roleConfig, type Role } from "@/lib/roles";

export const metadata: Metadata = { title: "Users & invitations · School Pay" };

type Row = { id: number; name: string; email: string; role: Role; status: string; campus: string | null; last_login_at: string | null; access_expires_on: string | null; can_recover: boolean };

export default async function UsersPage({ searchParams }: PageProps<"/admin/users">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const filter = ["invited", "active", "disabled", "locked"].includes(String(sp.status ?? "")) && !sp.invited ? String(sp.status) : "all";
  const rows = await sql<Row[]>`
    select u.id, u.name, u.email, u.role, u.status, c.name as campus, u.last_login_at::text, u.access_expires_on::text, has_recovery_email(u.id) as can_recover
    from users u left join campuses c on c.id = u.campus_id
    where u.school_id = ${user.schoolId} and u.role not in ('parent','student') ${filter === "all" ? sql`` : sql`and u.status = ${filter}`}
    order by (u.status = 'invited') desc, u.name`;
  const [k] = await sql<{ active: number; invited: number; locked: number; disabled: number }[]>`
    select count(*) filter (where status = 'active')::int as active, count(*) filter (where status = 'invited')::int as invited,
      count(*) filter (where status = 'locked')::int as locked, count(*) filter (where status = 'disabled')::int as disabled
    from users where school_id = ${user.schoolId} and role not in ('parent','student')`;
  const link = sp.invited || sp.created ? await keptLink("staff-login") : null;
  const err: Record<string, string> = { self: "You can’t disable your own account.", missing: "That account was not found or can’t be changed." };

  return (
    <>
      <PageHeader title="Users & invitations" subtitle="Staff accounts, roles, campuses and pending invitations" actions={<><ButtonLink href="/admin/users/invite" size="sm">Invite user</ButtonLink><ButtonLink href="/admin/users/new" size="sm" variant="secondary">Create user</ButtonLink><ButtonLink href="/admin/coordinators" size="sm" variant="secondary">Coordinator permissions</ButtonLink></>} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{err[sp.error] ?? "Something went wrong."}</Notice></div>}
      {(sp.invited || sp.created) && (
        <div className="mb-4">
          <Notice>{sp.invited ? "Invitation created." : "Account created."}{link ? " If the email doesn’t reach them, share this one-time link with the person. It works for 7 days and is shown here for 5 minutes:" : ""}</Notice>
          {link && <p className="mt-2 rounded-12 border border-line bg-paper px-4 py-3 font-mono text-[12px] break-all text-ink">{link}</p>}
        </div>
      )}
      {sp.status && !sp.invited && filter === "all" && <div className="mb-4"><Notice>Account {sp.status === "active" ? "enabled" : "disabled"}.</Notice></div>}
      <StatGrid>
        <StatCard label="Active accounts" value={k.active} />
        <StatCard label="Pending invitations" value={k.invited} tone="blue" />
        <StatCard label="Locked" value={k.locked} tone={k.locked ? "coral" : "brand"} note="After 5 failed sign-ins" />
        <StatCard label="Disabled" value={k.disabled} tone="amber" />
      </StatGrid>
      <div className="mt-6 empty:hidden" id="accounts"><RecoveryResult back="/admin/users" sp={sp} name={rows.find((r) => r.id === Number(sp.recovery))?.name} /></div>
      <Card className="mt-6 p-6">
        <CardHeader title="Staff accounts" subtitle="Parents and students get accounts through admissions" action={<Tabs current={filter} items={[{ label: "All", value: "all", href: "/admin/users" }, { label: "Invited", value: "invited", href: "/admin/users?status=invited" }, { label: "Active", value: "active", href: "/admin/users?status=active" }, { label: "Locked", value: "locked", href: "/admin/users?status=locked" }, { label: "Disabled", value: "disabled", href: "/admin/users?status=disabled" }]} />} />
        <div className="mt-4">
          <DataTable rows={rows} rowKey={(r) => r.id} empty="No accounts match this filter." columns={[
            { key: "n", header: "Person", cell: (r) => <span><span className="font-bold">{r.name}</span><br /><span className="text-[11px] text-muted">{r.email}</span></span> },
            { key: "r", header: "Role", cell: (r) => roleConfig[r.role]?.label ?? r.role },
            { key: "c", header: "Campus", cell: (r) => r.campus ?? "All campuses" },
            { key: "l", header: "Last sign-in", cell: (r) => (r.last_login_at ? ago(r.last_login_at) : "Never") },
            { key: "p", header: "Forgotten password", cell: (r) => (r.status === "invited" ? "—" : r.can_recover ? "Own email" : <span className="text-muted">No verified email</span>) },
            { key: "e", header: "Access until", cell: (r) => (r.access_expires_on ? date(r.access_expires_on) : "No expiry") },
            { key: "s", header: "Status", cell: (r) => <StatusBadge status={r.status === "invited" ? "pending" : r.status === "disabled" ? "inactive" : r.status === "locked" ? "suspended" : "active"} label={r.status} /> },
            { key: "a", header: "", align: "right", cell: (r) => r.id === user.id ? <span className="text-[11px] text-muted">You</span> : r.status === "invited"
              ? <form action={resendInvite.bind(null, r.id)}><Button size="sm" variant="secondary">Resend invitation</Button></form>
              : <div className="flex flex-col items-end gap-2"><form action={setUserStatus.bind(null, r.id, r.status === "disabled" || r.status === "locked" ? "active" : "disabled")}><Button size="sm" variant={r.status === "active" ? "ghost" : "secondary"}>{r.status === "active" ? "Disable" : r.status === "locked" ? "Unlock" : "Enable"}</Button></form>{r.status !== "disabled" && <details><summary className="text-[11px] font-bold text-brand">Forgot password</summary><div className="mt-2"><RecoveryForm userId={r.id} name={r.name} back="/admin/users" /></div></details>}</div> },
          ]} />
        </div>
      </Card>
    </>
  );
}
