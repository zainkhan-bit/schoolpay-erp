import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty";
import { Input } from "@/components/ui/form";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { pkr } from "@/lib/format";
import { FilterForm } from "@/components/ui/filter-form";

export const metadata: Metadata = { title: "Search · School Pay" };
type Hit = { href: string; title: string; detail: string };

const STUDENT_HREF: Record<string, (id: number) => string> = {
  school_admin: (id) => `/admin/students/${id}`, accountant: (id) => `/accountant/collect?student=${id}`, teacher: () => "/teacher/attendance",
  hr_officer: () => "#", librarian: (id) => `/library/issue?member=student-${id}`, transport_manager: () => "/transport/assignments",
};

export default async function SearchPage({ searchParams }: PageProps<"/search">) {
  const user = await requireUser();
  const sp = await searchParams;
  const q = (typeof sp.q === "string" ? sp.q : "").trim().slice(0, 60);
  const groups: { title: string; hits: Hit[] }[] = [];
  if (q.length >= 2 && user.schoolId) {
    const like = `%${q}%`;
    const staff = user.role !== "parent" && user.role !== "student";
    if (staff) {
      const s = await sql<{ id: number; full_name: string; admission_no: string; label: string; status: string }[]>`
        select s.id, s.full_name, s.admission_no, coalesce(c.name || ' ' || se.name, '') as label, s.status from students s
        left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id
        where s.school_id = ${user.schoolId} and (s.full_name ilike ${like} or s.admission_no ilike ${like} or s.learner_id = (select id from learners where uid = ${q.trim()})) order by s.status = 'active' desc, s.full_name limit 8`;
      groups.push({ title: "Students", hits: s.map((r) => ({ href: (STUDENT_HREF[user.role] ?? (() => "#"))(r.id), title: r.full_name, detail: `${r.admission_no} · ${r.label}${r.status === "active" ? "" : ` · ${r.status}`}` })) });
      const e = await sql<{ id: number; name: string; designation: string; employee_no: string }[]>`
        select id, name, designation, employee_no from employees where school_id = ${user.schoolId} and (name ilike ${like} or employee_no ilike ${like}) order by name limit 6`;
      groups.push({ title: "Staff", hits: e.map((r) => ({ href: user.role === "hr_officer" || user.role === "school_admin" ? `/hr/employees/${r.id}` : "#", title: r.name, detail: `${r.employee_no} · ${r.designation}` })) });
    }
    if (["school_admin", "accountant"].includes(user.role)) {
      const inv = await sql<{ invoice_no: string; full_name: string; amount: number; status: string }[]>`
        select i.invoice_no, s.full_name, (i.amount - i.discount + i.fine)::float as amount, i.status from invoices i join students s on s.id = i.student_id
        where i.school_id = ${user.schoolId} and (i.invoice_no ilike ${like} or s.full_name ilike ${like}) order by i.issued_on desc limit 6`;
      groups.push({ title: "Invoices", hits: inv.map((r) => ({ href: `/invoices/${r.invoice_no}`, title: r.invoice_no, detail: `${r.full_name} · ${pkr(r.amount)} · ${r.status}` })) });
      const rc = await sql<{ receipt_no: string; full_name: string; amount: number }[]>`
        select p.receipt_no, s.full_name, p.amount::float from payments p join students s on s.id = p.student_id
        where p.school_id = ${user.schoolId} and (p.receipt_no ilike ${like} or p.reference ilike ${like}) order by p.received_at desc limit 6`;
      groups.push({ title: "Receipts", hits: rc.map((r) => ({ href: `/receipts/${r.receipt_no}`, title: r.receipt_no, detail: `${r.full_name} · ${pkr(r.amount)}` })) });
    }
    if (user.role === "school_admin") {
      const a = await sql<{ ref_no: string; student_name: string; status: string }[]>`select ref_no, student_name, status from applications where school_id = ${user.schoolId} and (ref_no ilike ${like} or student_name ilike ${like}) order by submitted_at desc limit 6`;
      groups.push({ title: "Applications", hits: a.map((r) => ({ href: `/admin/admissions/${r.ref_no}`, title: r.student_name, detail: `${r.ref_no} · ${r.status.replace("_", " ")}` })) });
      const d = await sql<{ serial_no: string; title: string }[]>`select serial_no, title from documents where school_id = ${user.schoolId} and (serial_no ilike ${like} or title ilike ${like}) order by issued_at desc limit 6`;
      groups.push({ title: "Documents", hits: d.map((r) => ({ href: `/documents/${r.serial_no}`, title: r.title, detail: r.serial_no })) });
    }
    if (staff) {
      const b = await sql<{ id: number; title: string; author: string }[]>`select id, title, author from books where school_id = ${user.schoolId} and (title ilike ${like} or author ilike ${like} or isbn ilike ${like}) order by title limit 6`;
      groups.push({ title: "Library books", hits: b.map((r) => ({ href: user.role === "librarian" || user.role === "school_admin" ? `/library/catalog/${r.id}` : "#", title: r.title, detail: r.author })) });
    }
    if (!staff) {
      const n = await sql<{ id: number; title: string; body: string }[]>`select id, title, body from notices where school_id = ${user.schoolId} and status <> 'draft' and published_at <= now() and (title ilike ${like} or body ilike ${like}) order by published_at desc limit 6`;
      groups.push({ title: "Notices", hits: n.map((r) => ({ href: "/inbox", title: r.title, detail: r.body.slice(0, 80) })) });
    }
  }
  const total = groups.reduce((a, g) => a + g.hits.length, 0);
  return (
    <>
      <PageHeader title="Search" subtitle={q ? `${total} result${total === 1 ? "" : "s"} for “${q}”` : "Find students, staff, invoices, receipts and more"} />
      <FilterForm action="/search" wait={500} className="mb-6 flex gap-2"><Input name="q" defaultValue={q} placeholder="Name, admission number, invoice or receipt number" aria-label="Search" className="max-w-[520px]" autoFocus /><Button>Search</Button></FilterForm>
      {q.length > 0 && q.length < 2 && <p className="text-[12px] text-muted">Type at least 2 characters.</p>}
      {q.length >= 2 && total === 0 && <Card className="p-6"><EmptyState title="No matches" body="Check the spelling or try an admission, invoice or receipt number." /></Card>}
      <div className="grid gap-6 xl:grid-cols-2">
        {groups.filter((g) => g.hits.length).map((g) => (
          <Card key={g.title} className="p-6">
            <CardHeader title={g.title} action={<Badge tone="gray">{g.hits.length}</Badge>} />
            <ul className="mt-3 divide-y divide-line">{g.hits.map((h, i) => <li key={i}><Link href={h.href} className="block py-3 hover:text-brand"><span className="block text-[13px] font-bold text-ink">{h.title}</span><span className="block text-[12px] text-muted">{h.detail}</span></Link></li>)}</ul>
          </Card>
        ))}
      </div>
    </>
  );
}
