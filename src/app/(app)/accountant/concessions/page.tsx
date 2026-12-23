import type { Metadata } from "next";
import { StudentPicker } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { decideConcession, requestConcession } from "@/lib/actions/finance";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getSetting } from "@/lib/settings";
import { date } from "@/lib/format";

export const metadata: Metadata = { title: "Concessions · School Pay" };
const KIND = { sibling: "Sibling", merit: "Merit scholarship", need: "Financial need", staff_child: "Staff child" } as const;

export default async function Concessions({ searchParams }: PageProps<"/accountant/concessions">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const sp = await searchParams;
  const { concessionSelfPercent: limit } = await getSetting(user.schoolId, "approvals");
  const rows = await sql<{ id: number; full_name: string; admission_no: string; kind: keyof typeof KIND; percent: number; reason: string; status: string; created_at: string }[]>`
    select c.id, s.full_name, s.admission_no, c.kind, c.percent::float, c.reason, c.status, c.created_at::text from concessions c join students s on s.id = c.student_id
    where c.school_id = ${user.schoolId} order by c.status = 'pending' desc, c.created_at desc limit 80`;
  const students = await sql<{ admission_no: string; full_name: string; label: string }[]>`
    select s.admission_no, s.full_name, c.name || se.name as label from students s join sections se on se.id = s.section_id join classes c on c.id = se.class_id where s.school_id = ${user.schoolId} and s.status = 'active' order by s.full_name`;
  const pending = rows.filter((r) => r.status === "pending");
  return (
    <>
      <PageHeader title="Concessions" subtitle={`${rows.filter((r) => r.status === "approved").length} approved · ${pending.length} awaiting approval`} />
      {sp.approved && <div className="mb-4"><Notice>Concession approved. It applies to the next invoices generated.</Notice></div>}
      {sp.pending && <div className="mb-4"><Notice>Concessions above {limit}% need a school administrator’s approval. Request sent.</Notice></div>}
      {sp.decided && <div className="mb-4"><Notice>Concession {String(sp.decided)}.</Notice></div>}
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{sp.error === "student" ? "Choose a student from the list." : "Choose a type, a percentage between 1 and 100, and a reason."}</Notice></div>}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="p-6">
          <CardHeader title="Concession register" />
          <ul className="mt-4 divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-[13px]">
                <div><p className="font-bold text-ink">{r.full_name} · {r.percent}%</p><p className="text-[12px] text-muted">{r.admission_no} · {KIND[r.kind] ?? r.kind} · {r.reason || "—"} · {date(r.created_at)}</p></div>
                <div className="flex items-center gap-2">
                  <Badge tone={r.status === "approved" ? "mint" : r.status === "pending" ? "amber" : "coral"}>{r.status}</Badge>
                  {r.status === "pending" && user.role === "school_admin" && <><form action={decideConcession.bind(null, r.id, "approved")}><Button size="sm">Approve</Button></form><form action={decideConcession.bind(null, r.id, "rejected")}><Button size="sm" variant="secondary">Reject</Button></form></>}
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="h-fit p-6">
          <CardHeader title="New concession" subtitle={limit > 0 ? `Up to ${limit}% is approved immediately` : "The school admin approves every concession"} />
          <form action={requestConcession} className="mt-4 space-y-3">
            <FormField label="Student" name="student"><StudentPicker students={students} /></FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Type" name="kind"><Select id="kind" name="kind">{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></FormField>
              <FormField label="Percent" name="percent"><Input id="percent" name="percent" type="number" min={1} max={100} defaultValue={10} /></FormField>
            </div>
            <FormField label="Reason" name="reason"><Input id="reason" name="reason" required /></FormField>
            <Button className="w-full">Save concession</Button>
          </form>
        </Card>
      </div>
    </>
  );
}
