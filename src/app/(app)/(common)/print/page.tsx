import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Select } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { todayISO } from "@/lib/format";
import { examsFor, printableSections, voucherPeriods } from "@/lib/queries/print";

export const metadata: Metadata = { title: "Bulk printing · School Pay" };

function PrintCard({ title, subtitle, action, children }: { title: string; subtitle: string; action: string; children: ReactNode }) {
  return (
    <Card className="p-6">
      <CardHeader title={title} subtitle={subtitle} />
      <form action={action} className="mt-4 grid gap-3 sm:grid-cols-2">
        {children}
        <div className="flex items-end sm:col-span-2"><button className="h-[42px] w-full rounded-12 bg-brand px-4 text-[13px] font-bold text-paper hover:opacity-90">Open print preview</button></div>
      </form>
    </Card>
  );
}

export default async function BulkPrintHub() {
  const user = await requireSchoolUser(["school_admin", "accountant", "teacher"]);
  const fees = user.role !== "teacher";
  const academics = user.role !== "accountant";
  const [sections, exams, periods] = await Promise.all([
    printableSections(user),
    academics ? examsFor(user.schoolId) : Promise.resolve([]),
    fees ? voucherPeriods(user.schoolId) : Promise.resolve([]),
  ]);
  const cardExams = user.role === "teacher" ? exams.filter((e) => e.status === "published") : exams;
  const sectionOptions = (all: boolean) => (
    <>
      {all && <option value="all">All {user.role === "teacher" ? "my" : ""} sections</option>}
      {sections.map((s) => <option key={s.id} value={s.id}>{s.label} ({s.students})</option>)}
    </>
  );
  const classes = [...new Map(sections.map((s) => [s.class_id, s.label.split(" ").slice(0, -1).join(" ") || s.label])).entries()];
  return (
    <>
      <PageHeader title="Bulk printing" subtitle="Fee vouchers, report cards, result sheets and class sheets for a whole class or the whole school" />
      <div className="grid gap-6 xl:grid-cols-2">
        {fees && (
          <PrintCard title="Fee vouchers" subtitle="Three copies per page: bank, school and parent" action="/print/vouchers">
            <FormField label="Fee month" name="period"><Select id="period" name="period" required>{periods.map((p) => <option key={p.period} value={p.period}>{p.period} ({p.n})</option>)}</Select></FormField>
            <FormField label="Class" name="v_section"><Select id="v_section" name="section"><option value="">Whole school</option>{sectionOptions(false)}</Select></FormField>
            <FormField label="Include" name="open" className="sm:col-span-2"><Select id="open" name="open" defaultValue="1"><option value="1">Only vouchers with a balance</option><option value="0">All vouchers, including paid</option></Select></FormField>
          </PrintCard>
        )}
        {academics && (
          <>
            <PrintCard title="Report cards" subtitle="One card per student, one A4 page each" action="/print/report-cards">
              <FormField label="Exam" name="rc_exam"><Select id="rc_exam" name="exam" required>{cardExams.map((e) => <option key={e.id} value={e.id}>{e.name}{e.status !== "published" ? " (not published)" : ""}</option>)}</Select></FormField>
              <FormField label="Section" name="rc_section"><Select id="rc_section" name="section" required>{sectionOptions(false)}</Select></FormField>
            </PrintCard>
            <PrintCard title="Result sheet" subtitle="Every student and subject of a section on one landscape page" action="/print/results">
              <FormField label="Exam" name="rs_exam"><Select id="rs_exam" name="exam" required>{exams.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></FormField>
              <FormField label="Section" name="rs_section"><Select id="rs_section" name="section" required>{sectionOptions(true)}</Select></FormField>
            </PrintCard>
            <PrintCard title="Attendance register" subtitle="Monthly grid, filled from saved attendance or blank" action="/print/attendance">
              <FormField label="Month" name="month"><Input id="month" name="month" type="month" defaultValue={todayISO().slice(0, 7)} required /></FormField>
              <FormField label="Section" name="at_section"><Select id="at_section" name="section" required>{sectionOptions(true)}</Select></FormField>
              <FormField label="Type" name="blank" className="sm:col-span-2"><Select id="blank" name="blank" defaultValue="0"><option value="0">Filled from saved attendance</option><option value="1">Blank register to fill by hand</option></Select></FormField>
            </PrintCard>
            <PrintCard title="Class list" subtitle="Students with guardians, or blank columns for ticking" action="/print/class-list">
              <FormField label="Section" name="cl_section"><Select id="cl_section" name="section" required>{sectionOptions(true)}</Select></FormField>
              <FormField label="Blank columns" name="blanks"><Select id="blanks" name="blanks" defaultValue="0">{[0, 2, 4, 6, 8].map((n) => <option key={n} value={n}>{n === 0 ? "None (show details)" : n}</option>)}</Select></FormField>
              <FormField label="Heading" name="title" className="sm:col-span-2"><Input id="title" name="title" placeholder="Class list" maxLength={60} /></FormField>
            </PrintCard>
            <PrintCard title="Date sheet" subtitle="Exam timetable, one page per class" action="/print/date-sheet">
              <FormField label="Exam" name="ds_exam"><Select id="ds_exam" name="exam" required>{exams.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></FormField>
              <FormField label="Class" name="ds_class"><Select id="ds_class" name="class" required><option value="all">All classes</option>{classes.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select></FormField>
            </PrintCard>
          </>
        )}
      </div>
    </>
  );
}
