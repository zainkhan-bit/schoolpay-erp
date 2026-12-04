import type { Metadata } from "next";
import { FeatureCard, Hero, Section } from "@/components/features/site";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = { title: "Features · School Pay" };

const GROUPS: [string, string, [string, string][]][] = [
  ["School office", "For principals and administrators", [["Admissions pipeline", "Review applications, verify documents and enrol with one click."], ["Student records", "Profiles, guardians, documents, archive and restore."], ["Timetable & cover", "Clash-checked timetables and same-day cover lessons."], ["Certificates & ID cards", "Character, leaving and completion certificates with QR verification."], ["Notifications", "SMS, WhatsApp and email templates with consent and scheduling."], ["AI assistant", "Drafts notices and summaries from your school’s data, with personal data protection."]]],
  ["Accounts", "For accountants and bursars", [["Fee collection", "Family accounts, partial payments and printed receipts."], ["Invoices & reminders", "Monthly invoice runs, late fines and reminder messages."], ["Online payments", "JazzCash, Easypaisa and bank transfer with reconciliation."], ["Expenses & cash book", "Approvals, cash handovers and day-end balances."]]],
  ["Classroom", "For teachers", [["Registers", "Take attendance in seconds, approve parents’ leave requests."], ["Gradebook", "Enter marks for your subjects; results publish when the office is ready."], ["Homework", "Set work, collect submissions and give feedback."]]],
  ["Families", "For parents and students", [["Parent portal", "Fees, attendance, results and bus tracking for every child."], ["Student portal", "Homework, timetable, results and notices."], ["Messaging", "Message teachers and the office without sharing phone numbers."]]],
];

export default function Features() {
  return (
    <>
      <Hero eyebrow="Features" title="One record, every role" body="Everything below is included in the product today. Plans differ by school size and optional modules.">
        <ButtonLink href="/pricing">See pricing</ButtonLink>
      </Hero>
      {GROUPS.map(([title, sub, items]) => (
        <Section key={title} title={title} subtitle={sub}>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">{items.map(([t, b], i) => <FeatureCard key={t} title={t} body={b} tone={(["mint", "blue", "amber", "coral"] as const)[i % 4]} />)}</div>
        </Section>
      ))}
    </>
  );
}
