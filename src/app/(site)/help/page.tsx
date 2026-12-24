import type { ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Hero, Section } from "@/components/features/site";

export const metadata: Metadata = { title: "Help centre · School Pay" };

const FAQ: [string, string, [string, ReactNode][]][] = [
  ["parents", "Parents", [
    ["How do I pay fees online?", <>Sign in, open <b>Fees & receipts</b>, press <b>Pay</b> next to the invoice and choose JazzCash, Easypaisa or bank transfer. Your receipt is issued as soon as the payment is confirmed.</>],
    ["I paid but the invoice still shows due.", "Online payments are confirmed within minutes. Cash and cheque payments appear once the accounts office records them. If it still shows due the next day, message the accounts office from your inbox."],
    ["My child forgot their password.", <>Open <b>Child overview</b> and choose <b>Help reset password</b>. Your child then picks a new password on their own phone. You need a verified personal email for this; otherwise the school office can help.</>],
    ["Why do I get no emails?", <>Alerts are in the app by default. Verify a personal email under <b>My account</b>, then turn it on in <b>Alert settings</b>. Your school login ID is not a mailbox.</>],
    ["How do I request leave for my child?", <>Open <b>Attendance</b> and use <b>Request leave</b>. The class teacher approves it and the register is updated.</>],
  ]],
  ["staff", "School staff", [
    ["I forgot my password.", <>Use <Link className="font-bold text-brand" href="/forgot-password">Forgot password</Link>. You can enter your School Pay ID, school sign-in address or personal email. The link goes to your verified personal email. No verified email? Ask your school office for a one-time link. After 5 wrong attempts your account is locked for your safety; reset the password to unlock it.</>],
    ["Can a teacher change marks after results are published?", "No. Once the office publishes results, marks are locked. The administrator can reopen marking if a correction is needed, and the change is logged."],
    ["How do I check a certificate is genuine?", <>Scan the QR code or enter the code on our <Link className="font-bold text-brand" href="/check">verification page</Link>.</>],
  ]],
  ["schools", "New schools", [
    ["How long does setup take?", "Most schools are live within a week: we create your workspace, you import students and fee structures, and invite staff."],
    ["Can we try it first?", <>Yes. <Link className="font-bold text-brand" href="/register">Register your school</Link> for a 14-day trial.</>],
  ]],
];

export default function Help() {
  return (
    <>
      <Hero eyebrow="Help centre" title="Answers to common questions" body="Can’t find what you need? Contact your school office or write to us." />
      {FAQ.map(([id, title, items]) => (
        <Section key={id} title={title}>
          <div className="space-y-3">
            {items.map(([q, a]) => (
              <details key={q} className="rounded-16 border border-line bg-paper p-5 shadow-card">
                <summary className="cursor-pointer text-[14px] font-bold text-ink">{q}</summary>
                <p className="mt-3 text-[13px] text-muted">{a}</p>
              </details>
            ))}
          </div>
        </Section>
      ))}
    </>
  );
}
