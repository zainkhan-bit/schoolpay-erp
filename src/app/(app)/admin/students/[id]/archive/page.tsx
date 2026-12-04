import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { pkr } from "@/lib/format";
import { archiveStudent } from "./actions";

export const metadata: Metadata = { title: "Archive student · School Pay" };
const ERR: Record<string, string> = { reason: "Give a reason of at least 10 characters.", status: "Choose why the student is leaving.", confirm: "Type ARCHIVE in capitals to confirm." };

export default async function ArchivePage({ params, searchParams }: PageProps<"/admin/students/[id]/archive">) {
  const user = await requireSchoolUser(["school_admin"]);
  const id = Number((await params).id);
  const sp = await searchParams;
  const [s] = await sql<{ id: number; full_name: string; admission_no: string; archived_at: string | null; balance: number; loans: number; bus: number; login: boolean }[]>`
    select s.id, s.full_name, s.admission_no, s.archived_at::text,
      coalesce((select sum(amount - discount + fine - paid) from invoices where student_id = s.id and status in ('unpaid','partial','overdue')),0)::float as balance,
      (select count(*) from book_loans where student_id = s.id and returned_on is null)::int as loans,
      (select count(*) from transport_assignments where student_id = s.id)::int as bus,
      s.user_id is not null as login
    from students s where s.id = ${id} and s.school_id = ${user.schoolId}`;
  if (!s) notFound();
  if (s.archived_at) return <><PageHeader title="Archive student record" /><Notice tone="amber">This record is already archived.</Notice></>;
  const warnings = [
    s.balance > 0 && `${pkr(s.balance)} in unpaid fees stays on the family ledger.`,
    s.loans > 0 && `${s.loans} library book${s.loans > 1 ? "s are" : " is"} still on loan.`,
    s.bus > 0 && "The transport seat will be released.",
    s.login && "The student's sign-in will be disabled.",
  ].filter(Boolean) as string[];
  return (
    <>
      <PageHeader title="Archive student record" subtitle={`${s.full_name} · ${s.admission_no}`} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      <form action={archiveStudent.bind(null, s.id)}>
        <BuilderLayout
          summary={[["Action", "Archive student record"], ["Record", s.admission_no], ["Reversible", "Yes, restore any time"]]}
          steps={[{ label: "Reason required", done: false }, { label: "Review impact", done: warnings.length === 0 }, { label: "Type ARCHIVE", done: false }, { label: "Audit entry", done: false }]}
          actions={<><ButtonLink href={`/admin/students/${s.id}`} variant="secondary">Cancel</ButtonLink><SubmitButton variant="danger" pendingText="Archiving…">Confirm archive</SubmitButton></>}
        >
          <Card className="p-6">
            <CardHeader title="Archive record" subtitle="Archived students are hidden from registers, fee runs and class lists. History, receipts and results are kept." />
            {warnings.length > 0 && <div className="mt-4"><Notice tone="amber"><ul className="list-disc space-y-1 pl-4">{warnings.map((w) => <li key={w}>{w}</li>)}</ul></Notice></div>}
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Leaving status" name="status"><Select id="status" name="status" defaultValue="transferred"><option value="transferred">Transferred to another school</option><option value="graduated">Graduated</option><option value="inactive">Withdrawn</option></Select></FormField>
              <FormField label="Type ARCHIVE to confirm" name="confirm"><Input id="confirm" name="confirm" autoComplete="off" placeholder="ARCHIVE" /></FormField>
              <div className="sm:col-span-2"><FormField label="Reason" name="reason"><Textarea id="reason" name="reason" rows={3} placeholder="e.g. Family relocated to Islamabad; leaving certificate issued" /></FormField></div>
            </div>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}
