import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty";
import { FormField, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { saveCoordinator } from "@/lib/actions/school";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";

export const metadata: Metadata = { title: "Coordinator permissions · School Pay" };

type Coord = { id: number; name: string; email: string; campus_id: number | null; campus: string | null; students: boolean | null; staff: boolean | null; finance: boolean | null; credentials: boolean | null };
const GRANTS: [keyof Coord, string, string][] = [
  ["students", "Student management", "Student directory, attendance register and timetables"],
  ["staff", "Staff management", "Staff attendance, QR sessions and teacher complaints"],
  ["finance", "Financial access", "Fee balances and collection summaries"],
  ["credentials", "Account credentials", "Reset passwords and resend invitations"],
];

export default async function CoordinatorsPage({ searchParams }: PageProps<"/admin/coordinators">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const coords = await sql<Coord[]>`
    select u.id, u.name, u.email, g.campus_id, c.name as campus, g.students, g.staff, g.finance, g.credentials
    from users u left join coordinator_grants g on g.user_id = u.id left join campuses c on c.id = g.campus_id
    where u.school_id = ${user.schoolId} and u.role = 'coordinator' order by u.name`;
  const campuses = await sql<{ id: number; name: string }[]>`select id, name from campuses where school_id = ${user.schoolId} and status = 'active' order by is_main desc, name`;
  const sel = coords.find((c) => c.id === Number(sp.user)) ?? coords[0];

  return (
    <>
      <PageHeader title="Coordinator permissions" subtitle="Assign one branch or school-wide access. Grants are enforced by the server on every request." actions={<ButtonLink href="/admin/users/invite" size="sm" variant="secondary">Invite a coordinator</ButtonLink>} />
      {sp.saved && <div className="mb-4"><Notice>Permissions saved. They apply on the coordinator’s next page load.</Notice></div>}
      {sp.error && <div className="mb-4"><Notice tone="coral">Choose a coordinator account.</Notice></div>}
      {!sel ? (
        <EmptyState title="No coordinators yet" body="Invite a staff member with the Coordinator role, then choose what they can manage here." action={<ButtonLink href="/admin/users/invite">Invite user</ButtonLink>} />
      ) : (
        <form action={saveCoordinator}>
          <BuilderLayout
            summary={[["Coordinator", sel.name], ["Branch scope", sel.campus ?? "School-wide"], ["Grants", GRANTS.filter(([k]) => sel[k]).length]]}
            steps={GRANTS.map(([k, label]) => ({ label, done: Boolean(sel[k]) }))}
            actions={<><SubmitButton>Save permissions</SubmitButton><ButtonLink href="/admin/users" variant="secondary">Back to users</ButtonLink></>}
          >
            <Card className="p-6">
              <CardHeader title="Access management" subtitle="Financial and credential grants are off unless you turn them on" />
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <FormField label="Coordinator" name="user_id">
                  <Select id="user_id" name="user_id" defaultValue={String(sel.id)}>{coords.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.email}</option>)}</Select>
                </FormField>
                <FormField label="Branch scope" name="campus_id">
                  <Select id="campus_id" name="campus_id" defaultValue={String(sel.campus_id ?? 0)}><option value="0">School-wide</option>{campuses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
                </FormField>
              </div>
              <ul className="mt-6 divide-y divide-line">
                {GRANTS.map(([k, label, note]) => (
                  <li key={k} className="flex items-center justify-between gap-4 py-3">
                    <span><span className="block text-[13px] font-bold text-ink">{label}</span><span className="text-[11px] text-muted">{note}</span></span>
                    <label className="flex items-center gap-2 text-[12px] font-bold"><input type="checkbox" name={k} defaultChecked={Boolean(sel[k] ?? (k === "students"))} /> Granted</label>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[11px] text-muted">Changing the coordinator above and saving applies these grants to that person. Pick a person first to load their current grants:</p>
              <div className="mt-2 flex flex-wrap gap-2">{coords.map((c) => <ButtonLink key={c.id} href={`/admin/coordinators?user=${c.id}`} size="sm" variant={c.id === sel.id ? "primary" : "secondary"}>{c.name} {c.students === null && <Badge tone="amber">No grants</Badge>}</ButtonLink>)}</div>
            </Card>
          </BuilderLayout>
        </form>
      )}
    </>
  );
}
