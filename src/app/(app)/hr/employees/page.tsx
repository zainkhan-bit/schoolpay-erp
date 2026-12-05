import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/form";
import { ActionList } from "@/components/ui/list";
import { Meter } from "@/components/ui/bars";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { requireSchoolUser } from "@/lib/auth";
import { num, pct } from "@/lib/format";
import { getHrStats, listDepartments, listEmployees } from "@/lib/queries/hr";
import { FilterForm } from "@/components/ui/filter-form";

export const metadata: Metadata = { title: "Employees · School Pay" };
const str = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined);

export default async function EmployeesPage({ searchParams }: PageProps<"/hr/employees">) {
  const user = await requireSchoolUser(["hr_officer", "school_admin"]);
  const sp = await searchParams;
  const filters = { q: str(sp.q), department: str(sp.department), status: str(sp.status) };
  const [k, rows, departments, all] = await Promise.all([getHrStats(user.schoolId), listEmployees(user.schoolId, filters), listDepartments(user.schoolId), listEmployees(user.schoolId)]);
  const share = (f: (e: (typeof all)[number]) => boolean) => (all.length ? (all.filter(f).length / all.length) * 100 : 0);
  const completeness = [
    { label: "CNIC on file", v: share((e) => !!e.cnic) },
    { label: "Phone & email", v: share((e) => !!e.phone && !!e.email) },
    { label: "Login account", v: share((e) => !!e.user_id) },
  ];
  const csv = `/hr/employees/export?${new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][])}`;

  return (
    <>
      <PageHeader title="Employees" subtitle="Staff records, departments and employment status" actions={<ButtonLink href="/hr/employees/new" size="sm">Add employee</ButtonLink>} />
      <StatGrid>
        <StatCard label="Active" value={num(k.active)} note={`${pct(k.active, k.employees)} of workforce`} />
        <StatCard label="On leave" value={num(k.on_leave)} note="Long leave or maternity" tone="blue" />
        <StatCard label="Probation" value={num(k.probation)} note="Joined in the last 6 months" tone="amber" />
        <StatCard label="Documents due" value={num(k.docs_due)} note="Missing CNIC, phone or email" tone={k.docs_due ? "coral" : "brand"} />
      </StatGrid>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="p-5">
          <CardHeader title="Employee records" subtitle={`${rows.length} shown`} />
          <FilterForm className="mt-4 flex flex-wrap gap-2" action="/hr/employees">
            <Input name="q" defaultValue={filters.q} placeholder="Search name, number or role" aria-label="Search employees" className="w-64" />
            <Select name="department" defaultValue={filters.department ?? ""} aria-label="Department" className="w-44"><option value="">All departments</option>{departments.map((d) => <option key={d}>{d}</option>)}</Select>
            <Select name="status" defaultValue={filters.status ?? ""} aria-label="Status" className="w-36"><option value="">Current staff</option><option value="active">Active</option><option value="on_leave">On leave</option><option value="resigned">Resigned</option></Select>
            <button className="h-[42px] rounded-12 border border-line px-4 text-[12px] font-bold">Filter</button>
          </FilterForm>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-[12px]">
              <thead><tr className="bg-canvas text-[10px] font-bold text-muted uppercase"><th className="rounded-l-12 px-4 py-[10px]">Employee</th><th>Role</th><th>Department</th><th className="rounded-r-12">Status</th></tr></thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-3"><Link href={`/hr/employees/${e.id}`} className="flex items-center gap-3 font-bold text-ink hover:text-brand"><Avatar name={e.name} size={32} />{e.name}<span className="font-normal text-muted">{e.employee_no}</span></Link></td>
                    <td className="text-muted">{e.designation}</td>
                    <td className="text-muted">{e.department}</td>
                    <td>{e.status === "on_leave" ? <Badge tone="blue">On leave</Badge> : e.status === "resigned" ? <Badge tone="gray">Resigned</Badge> : e.probation ? <Badge tone="amber">Probation</Badge> : <Badge>Active</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && <p className="py-10 text-center text-[12px] text-muted">No employees match these filters.</p>}
          </div>
        </Card>
        <div className="space-y-6">
          <Card className="p-5">
            <CardHeader title="Profile completeness" subtitle="Items requiring review" />
            <ul className="mt-4 space-y-4">
              {completeness.map((c) => <li key={c.label} className="text-[12px]"><div className="mb-1 flex justify-between"><span className="font-bold text-ink">{c.label}</span><span className="text-muted">{Math.round(c.v)}%</span></div><Meter value={c.v} tone={c.v < 90 ? "amber" : "brand"} /></li>)}
            </ul>
          </Card>
          <Card className="p-5">
            <CardHeader title="Activity & controls" subtitle="Quick actions and export-ready reporting" />
            <ActionList items={[
              { label: "Add record", href: "/hr/employees/new" },
              { label: `Review leave requests (${k.pending_leave})`, href: "/hr/leave" },
              { label: "Mark staff attendance", href: "/hr/attendance" },
              { label: "Export report (CSV)", href: csv },
              { label: "Offer & appointment letters", href: "/hr/letters" },
            ]} />
          </Card>
        </div>
      </div>
    </>
  );
}
