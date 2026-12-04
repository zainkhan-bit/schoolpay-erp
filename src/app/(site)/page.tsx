import type { Metadata } from "next";
import { FeatureCard, Hero, Section } from "@/components/features/site";
import { ButtonLink } from "@/components/ui/button";
import { sql } from "@/lib/db";
import { num } from "@/lib/format";

export const metadata: Metadata = { title: "School Pay · Admissions, fees and family portal", description: "One system for admissions, fee collection, attendance, exams, transport and parent communication, built for schools in Pakistan." };

const MODULES: [string, string, "mint" | "blue" | "amber" | "coral"][] = [
  ["Admissions", "Online applications, document checks, seat availability and one-click enrolment with admission numbers.", "mint"],
  ["Fees & receipts", "Fee structures, monthly invoices, concessions, cash book, JazzCash, Easypaisa and bank transfer with verifiable receipts.", "amber"],
  ["Attendance", "Class registers, biometric device sync, leave requests from parents and automatic absence alerts.", "blue"],
  ["Exams & results", "Marks entry by subject teachers, grading scales, class positions and printable report cards.", "coral"],
  ["Parent & student portals", "Children’s results, attendance, homework, fees and bus tracking in one place, with secure messaging.", "mint"],
  ["Transport", "Routes and stops, vehicle compliance, trip boarding lists, incidents and live bus progress for parents.", "blue"],
];

export default async function Landing() {
  const [stats] = await sql<{ schools: number; students: number; receipts: number }[]>`
    select (select count(*) from schools where status <> 'suspended')::int as schools, (select count(*) from students where status = 'active')::int as students,
      (select count(*) from payments where status = 'completed')::int as receipts`;
  return (
    <>
      <Hero eyebrow="School management for Pakistan" title="Admissions, fees and families in one calm workspace" body="School Pay brings your office, teachers, accounts, transport and parents onto the same records, so fees are collected on time and nobody chases paperwork.">
        <ButtonLink href="/register">Register your school</ButtonLink>
        <ButtonLink href="/demo" variant="secondary">Book a demo</ButtonLink>
      </Hero>
      <Section>
        <dl className="grid gap-4 rounded-16 border border-line bg-paper p-6 shadow-card sm:grid-cols-3">
          {[["Schools on School Pay", num(stats.schools)], ["Students managed", num(stats.students)], ["Receipts issued", num(stats.receipts)]].map(([k, v]) => <div key={k}><dt className="text-[12px] font-bold text-muted">{k}</dt><dd className="mt-1 text-[30px] font-bold text-ink">{v}</dd></div>)}
        </dl>
      </Section>
      <Section title="Everything a school runs on" subtitle="Each role gets its own workspace: principal, teachers, accounts, HR, library, transport, parents and students.">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">{MODULES.map(([t, b, tone]) => <FeatureCard key={t} title={t} body={b} tone={tone} />)}</div>
      </Section>
      <Section title="Built for how schools here work">
        <div className="grid gap-4 md:grid-cols-3">
          <FeatureCard title="English and Urdu" body="Switch the interface language per user, with PKR currency and local date formats." />
          <FeatureCard title="Private by design" body="Each school’s records are kept separate, every sensitive action is logged, and admins can require two-step sign-in." tone="blue" />
          <FeatureCard title="Verifiable documents" body="Receipts, certificates and report cards carry a code anyone can check on our verification page." tone="amber" />
        </div>
      </Section>
      <Section>
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-16 bg-brand p-8 text-paper">
          <div><h2 className="text-[24px] font-bold">Try it with your own school</h2><p className="mt-1 text-[14px] opacity-80">Start with a 14-day trial. We help you import students and fee structures.</p></div>
          <ButtonLink href="/register" variant="secondary">Get started</ButtonLink>
        </div>
      </Section>
    </>
  );
}
