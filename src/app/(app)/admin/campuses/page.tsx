import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { SubmitButton } from "@/components/ui/submit";
import { saveCampus, setCampusStatus } from "@/lib/actions/school";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { num } from "@/lib/format";

export const metadata: Metadata = { title: "Branch management · School Pay" };

type Row = { id: number; name: string; code: string; address: string; phone: string; head: string | null; head_user_id: number | null; is_main: boolean; status: string; students: number; staff: number };
const ERR: Record<string, string> = {
  name: "Enter the branch name.", code: "Campus code must be 2–12 letters, numbers or dashes.", code_taken: "Another branch already uses that code.", address: "Enter the address.",
  phone: "Enter a valid contact number.", limit: "Your plan’s campus limit is reached. Upgrade the subscription to add more branches.", main: "The main campus can’t be disabled.",
  has_students: "Move or transfer the active students at this branch before disabling it.", missing: "That branch was not found.",
};

export default async function CampusesPage({ searchParams }: PageProps<"/admin/campuses">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const rows = await sql<Row[]>`
    select c.id, c.name, c.code, c.address, c.phone, u.name as head, c.head_user_id, c.is_main, c.status,
      (select count(*) from students s where s.campus_id = c.id and s.status = 'active')::int as students,
      (select count(*) from users x where x.campus_id = c.id and x.role not in ('parent','student'))::int as staff
    from campuses c left join users u on u.id = c.head_user_id where c.school_id = ${user.schoolId} order by c.is_main desc, c.name`;
  const [plan] = await sql<{ name: string; max_campuses: number }[]>`select p.name, p.max_campuses from schools s join subscription_plans p on p.id = s.plan_id where s.id = ${user.schoolId}`;
  const heads = await sql<{ id: number; name: string }[]>`select id, name from users where school_id = ${user.schoolId} and role in ('school_admin','coordinator') and status = 'active' order by name`;
  const editing = rows.find((r) => r.id === Number(sp.edit));
  const active = rows.filter((r) => r.status === "active").length;
  const error = typeof sp.error === "string" ? (ERR[sp.error] ?? "Please check the form.") : null;

  return (
    <>
      <PageHeader title="Branch management" subtitle="Manage authorized campuses and branches, their codes, addresses and administrators." actions={<ButtonLink href="/admin/campuses?new=1#form" size="sm">Add branch</ButtonLink>} />
      {error && <div className="mb-4"><Notice tone="coral">{error}{sp.n ? ` (${sp.n} active students)` : ""}</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Branch saved.</Notice></div>}
      {sp.status && <div className="mb-4"><Notice>Branch {sp.status === "active" ? "enabled" : "disabled"}.</Notice></div>}
      <Card className="mb-6 p-6">
        <CardHeader title="Campuses" subtitle={`${active} active of ${plan?.max_campuses ?? "—"} allowed on the ${plan?.name ?? ""} plan`} />
        <div className="mt-4">
          <DataTable rows={rows} rowKey={(r) => r.id} columns={[
            { key: "n", header: "Branch", cell: (r) => <span><span className="font-bold">{r.name}</span> {r.is_main && <Badge tone="blue">Main</Badge>}<br /><span className="text-[11px] text-muted">{r.address}</span></span> },
            { key: "c", header: "Code", cell: (r) => r.code || "—" },
            { key: "h", header: "Administrator", cell: (r) => r.head ?? "—" },
            { key: "s", header: "Students", align: "right", cell: (r) => num(r.students) },
            { key: "t", header: "Staff", align: "right", cell: (r) => num(r.staff) },
            { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status === "disabled" ? "inactive" : "active"} label={r.status === "disabled" ? "Disabled" : "Active"} /> },
            { key: "a", header: "", align: "right", cell: (r) => (
              <div className="flex justify-end gap-2">
                <ButtonLink href={`/admin/campuses?edit=${r.id}#form`} size="sm" variant="secondary">Edit</ButtonLink>
                {!r.is_main && <form action={setCampusStatus.bind(null, r.id, r.status === "active" ? "disabled" : "active")}><Button size="sm" variant={r.status === "active" ? "ghost" : "secondary"}>{r.status === "active" ? "Disable" : "Enable"}</Button></form>}
              </div>
            ) },
          ]} />
        </div>
      </Card>
      {(editing || sp.new) && (
        <form id="form" action={saveCampus}>
          {editing && <input type="hidden" name="id" value={editing.id} />}
          <BuilderLayout
            summary={[["Mode", editing ? "Edit branch" : "New branch"], ["Active branches", active], ["Plan limit", plan?.max_campuses ?? "—"]]}
            steps={[{ label: "Branch details", done: Boolean(editing) }, { label: "Review branch access", done: Boolean(editing?.head) }, { label: "Assign students and staff", done: Boolean(editing?.students) }]}
            actions={<><SubmitButton>Save branch</SubmitButton><ButtonLink href="/admin/campuses" variant="secondary">Cancel</ButtonLink></>}
          >
            <Card className="p-6">
              <CardHeader title={editing ? `Edit ${editing.name}` : "Add a branch"} subtitle="Staff assigned to a branch only switch to the branches they are authorized for" />
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <FormField label="Branch name" name="name"><Input id="name" name="name" required defaultValue={editing?.name} placeholder="Enter branch name" /></FormField>
                <FormField label="Campus code" name="code"><Input id="code" name="code" required defaultValue={editing?.code} placeholder="Enter code" /></FormField>
                <FormField label="Address" name="address" className="sm:col-span-2"><Input id="address" name="address" required defaultValue={editing?.address} placeholder="Enter address" /></FormField>
                <FormField label="Contact number" name="phone"><Input id="phone" name="phone" defaultValue={editing?.phone} /></FormField>
                <FormField label="Administrator" name="head_user_id"><Select id="head_user_id" name="head_user_id" defaultValue={String(editing?.head_user_id ?? 0)}><option value="0">Select user</option>{heads.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</Select></FormField>
              </div>
            </Card>
          </BuilderLayout>
        </form>
      )}
    </>
  );
}
