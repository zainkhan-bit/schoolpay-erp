import type { Metadata } from "next";
import { Hero, Prose } from "@/components/features/site";

export const metadata: Metadata = { title: "Privacy · School Pay" };

export default function Privacy() {
  return (
    <>
      <Hero eyebrow="Legal" title="Privacy notice" body="How School Pay handles personal information on behalf of schools." />
      <Prose>
        <p>Schools that use School Pay decide what information they record about students, families and staff. School Pay processes that information on the school’s behalf to provide the service.</p>
        <h2>What we process</h2>
        <ul><li>Student records: names, class, attendance, marks, documents.</li><li>Family contacts: guardian names, phone numbers, email addresses.</li><li>Payments: invoices, receipts and payment references. Card and wallet details are handled by the payment provider, not stored by School Pay.</li><li>Account and security logs: sign-ins, IP addresses and changes made, kept for auditing.</li></ul>
        <h2>How it is protected</h2>
        <ul><li>Each school’s records are separated, and staff only see what their role allows.</li><li>Passwords are stored as one-way hashes; administrators can require two-step sign-in.</li><li>Messages are only sent to families who have consented, and every sensitive action is logged.</li></ul>
        <h2>Your rights</h2>
        <p>To see, correct or delete information about you or your child, contact the school. They can export or archive records from their workspace.</p>
        <p className="text-muted">This notice is a template for the demo product and should be reviewed by a legal adviser before production use.</p>
      </Prose>
    </>
  );
}
