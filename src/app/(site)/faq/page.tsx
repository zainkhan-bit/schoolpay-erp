import type { Metadata } from "next";
import Link from "next/link";
import { Hero, Section } from "@/components/features/site";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = { title: "FAQ · School Pay" };

const QA: [string, React.ReactNode][] = [
  ["Who can use School Pay?", "School staff, students and guardians with accounts created or approved by their school. Each person only sees what their role allows."],
  ["How does a school register?", <>Submit a <Link className="font-bold text-brand" href="/register">school access request</Link>. Our team reviews it and sets up a 14-day trial workspace.</>],
  ["How do I apply for admission?", <>Use the <Link className="font-bold text-brand" href="/apply">online admission form</Link>, choose a participating school and submit. The school contacts you.</>],
  ["How do I recover access?", <>Use <Link className="font-bold text-brand" href="/forgot-password">account recovery</Link> with your School Pay ID or email. The link goes to your verified personal email. Without one, a parent can help their child from the family portal, and the school office can give anyone a one-time link.</>],
  ["How much does it cost?", <>See <Link className="font-bold text-brand" href="/pricing">pricing</Link>, or <Link className="font-bold text-brand" href="/demo">book a demo</Link> for a quote based on your school’s size.</>],
  ["Can parents pay fees online?", "Yes. Parents pay invoices through JazzCash, Easypaisa or bank transfer and get a receipt as soon as the payment is confirmed."],
  ["Is our data shared with other schools?", "No. Every school’s records are kept separate, and School Pay staff only access them for support you request."],
  ["Does it work in Urdu?", "Yes. Each person can choose English or Urdu, and Urdu pages read right to left."],
];

export default function Faq() {
  return (
    <>
      <Hero eyebrow="FAQ" title="Common questions" body="Short answers about accounts, admissions, fees and privacy." />
      <Section>
        <div className="space-y-3">
          {QA.map(([q, a]) => (
            <details key={q} className="rounded-16 border border-line bg-paper p-5 shadow-card">
              <summary className="cursor-pointer text-[15px] font-bold text-ink">{q}</summary>
              <p className="mt-2 text-[13px] text-muted">{a}</p>
            </details>
          ))}
        </div>
        <div className="mt-6 flex flex-wrap gap-3"><ButtonLink href="/contact">Contact us</ButtonLink><ButtonLink href="/help" variant="secondary">Help centre</ButtonLink></div>
      </Section>
    </>
  );
}
