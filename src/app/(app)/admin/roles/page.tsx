import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { Tabs } from "@/components/ui/tabs";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { PERMISSION_GROUPS, SCOPES } from "@/lib/permissions";
import { allowsRolePermission, ROLE_GRANTS, roleScope } from "@/lib/permission-policy";
import { roleConfig, type Role } from "@/lib/roles";
import { savePermissions } from "./actions";

export const metadata: Metadata = { title: "Roles & permissions · School Pay" };
const ROLES: Role[] = ["school_admin", "teacher", "accountant", "hr_officer", "librarian", "transport_manager", "parent", "student"];
const ERR: Record<string, string> = { locked: "This role's permissions are fixed.", scope: "Choose a scope.", settings: "Confirm that this role may change school settings." };

export default async function RolesPage({ searchParams }: PageProps<"/admin/roles">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const role = (ROLES.includes(sp.role as Role) ? sp.role : "teacher") as Role;
  const counts = await sql<{ role: string; n: number }[]>`select role::text, count(*)::int as n from users where school_id = ${user.schoolId} and status = 'active' group by role`;
  const n = (r: string) => counts.find((c) => c.role === r)?.n ?? 0;
  const rows = await sql<{ permission: string; allowed: boolean }[]>`select permission, allowed from role_permissions where school_id = ${user.schoolId} and role = ${role}::user_role`;
  const [scopes] = await sql<{ value: Record<string, string> }[]>`select value from school_settings where school_id = ${user.schoolId} and key = 'role_scopes'`;
  const fixed = role === "school_admin" || role === "parent" || role === "student";
  const has = (p: string) => allowsRolePermission(role, p, rows.find((r) => r.permission === p)?.allowed);
  const scope = roleScope(role, scopes?.value?.[role]);
  const groups = PERMISSION_GROUPS.map((group) => ({ ...group, items: group.items.filter(([key]) => fixed || ROLE_GRANTS[role]?.includes(key)) })).filter((group) => group.items.length);
  const granted = groups.flatMap((g) => g.items).filter(([k]) => has(k)).length;
  return (
    <>
      <PageHeader title="Roles & permissions" subtitle="Control what each staff role can see and change" />
      <div className="mb-6"><Tabs current={role} items={ROLES.map((r) => ({ label: roleConfig[r].label, href: `/admin/roles?role=${r}`, value: r, count: n(r) }))} /></div>
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Permissions saved. They apply the next time these users open a page.</Notice></div>}
      <form action={savePermissions.bind(null, role)}>
        <BuilderLayout
          summary={[["Role", roleConfig[role].label], ["Active users", n(role)], ["Permissions", `${granted} of ${groups.flatMap((g) => g.items).length}`]]}
          steps={[{ label: "Choose role", done: true }, { label: "Set scope", done: true }, { label: "Grant permissions", done: granted > 0 }, { label: "Review audit trail", done: false }]}
          actions={fixed ? <ButtonLink href="/admin/roles" variant="secondary">Back</ButtonLink> : <><ButtonLink href={`/admin/roles?role=${role}`} variant="secondary">Reset</ButtonLink><SubmitButton>Save permissions</SubmitButton></>}
        >
          <Card className="p-6">
            <CardHeader title={roleConfig[role].label} subtitle={fixed ? (role === "school_admin" ? "Administrators always have full access." : "Family accounts only see their own child's records.") : "Tick what this role may do"} action={fixed ? <Badge tone="gray">Fixed</Badge> : undefined} />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Scope" name="scope"><Select id="scope" name="scope" defaultValue={role === "parent" || role === "student" ? "own" : scope} disabled={fixed}>{Object.entries(SCOPES).filter(([key]) => fixed || (role === "teacher" ? key !== "all" : key === "all" || key === scope)).map(([k, v]) => <option key={k} value={k} disabled={!fixed && role !== "teacher" && k !== "all"}>{v}</option>)}</Select></FormField>
            </div>
            <div className="mt-6 grid gap-4 md:grid-cols-2">
              {groups.map((g) => (
                <fieldset key={g.group} className="rounded-12 border border-line p-4">
                  <legend className="px-1 text-[11px] font-bold uppercase text-muted">{g.group}</legend>
                  {g.items.map(([k, label]) => (
                    <label key={k} className="flex items-center justify-between gap-3 py-1 text-[13px]">
                      <span className="text-ink">{label}</span>
                      <input type="checkbox" name="perm" value={k} defaultChecked={has(k)} disabled={fixed} aria-label={label} />
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}
