import type { Metadata } from "next";
import Link from "next/link";
import { Hero, Prose } from "@/components/features/site";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Terms of service · School Pay", description: "The agreement between School Pay and the schools and people who use it." };

export default function Terms() {
  return (
    <>
      <Hero eyebrow="Legal" title="Terms of service" body={`The agreement between ${LEGAL.service} and the schools and people who use it.`} />
      <Prose>
        <p className="text-muted">Last updated: {LEGAL.updated}</p>
        <p>These terms apply to {LEGAL.service} ({LEGAL.website}), operated by {LEGAL.owner} (&ldquo;we&rdquo;, &ldquo;us&rdquo;). By registering a school, or by signing in as a staff member, parent or student, you agree to them. If you register on behalf of a school, you confirm you are authorised to bind that school.</p>

        <h2>1. The service</h2>
        <p>{LEGAL.service} is a hosted school management system for admissions, student records, attendance, timetables, exams, fees, payments, notifications and a family portal. We may improve, add or change features over time. We will not remove a core feature a school is paying for during its current billing period without notice.</p>

        <h2>2. Accounts</h2>
        <ul>
          <li>The school&rsquo;s administrator creates accounts for staff, parents and students and decides what each role can see and do.</li>
          <li>Keep your password and sign-in codes private. Do not share accounts. Tell your school straight away if you think your account has been misused.</li>
          <li>Schools must remove access for staff who leave and keep contact details up to date.</li>
        </ul>

        <h2>3. Plans, trials and billing</h2>
        <ul>
          <li>New schools receive a 14-day free trial. Some features may require choosing a plan to continue after the trial.</li>
          <li>Plans set limits such as the number of students and campuses. Prices are in Pakistani rupees and shown on the <Link href="/pricing" className="font-bold text-brand">pricing page</Link>.</li>
          <li>Subscriptions are billed monthly or yearly in advance. Invoices are due within 10 days. Yearly plans are discounted as shown at checkout.</li>
          <li>If an invoice stays unpaid after the due date and a grace period, we may make the workspace read-only or suspend it after giving notice. Records are kept, and full access returns once the account is settled.</li>
          <li>Fees already paid are not refundable for a billing period that has started, except where the law requires otherwise or we fail to provide the service.</li>
          <li>We may change prices with at least 30 days&rsquo; notice; changes apply from the next billing period.</li>
        </ul>

        <h2>4. Fees collected from families</h2>
        <p>{LEGAL.service} helps schools issue fee vouchers and record payments. The fee amounts, discounts, fines and refund rules are set by each school, and the contract for school fees is between the family and the school. Online payments are processed by third-party providers such as JazzCash, Easypaisa or banks under their own terms. We are not responsible for a provider&rsquo;s delays or errors, but we will help the school reconcile them.</p>

        <h2>5. School responsibilities</h2>
        <ul>
          <li>Only enter information you are allowed to collect, and get the consent of parents or guardians where required.</li>
          <li>Send messages (email or WhatsApp) only to people who expect them and have opted in, and only about school matters.</li>
          <li>Check the accuracy of fees, marks, results and certificates before issuing them.</li>
          <li>Comply with the laws of Pakistan that apply to your school, including the Prevention of Electronic Crimes Act, 2016.</li>
        </ul>

        <h2>6. Acceptable use</h2>
        <p>You must not: try to access another school&rsquo;s data or another person&rsquo;s account; probe, overload or disrupt the service; upload malware; copy or resell the service; use it to harass anyone or send spam; or upload content that is unlawful or that you have no right to share.</p>

        <h2>7. Your data</h2>
        <ul>
          <li>The school owns the records it enters. We use them only to provide the service, as described in our <Link href="/privacy" className="font-bold text-brand">privacy policy</Link>.</li>
          <li>Schools can export their data at any time while the subscription is active.</li>
          <li>When a subscription ends, we keep the records for 90 days so the school can export them, then delete them, except billing records we must keep by law.</li>
        </ul>

        <h2>8. Availability and support</h2>
        <p>We aim to keep the service available at all times, but there may be planned maintenance or interruptions beyond our control, such as hosting, internet or payment provider outages. We take regular backups. Support is provided by email at {LEGAL.email}.</p>

        <h2>9. Intellectual property</h2>
        <p>The software, design and branding of {LEGAL.service} belong to {LEGAL.owner}. Subscribing gives the school a non-exclusive right to use the service for its own operations during its subscription. Your data stays yours.</p>

        <h2>10. Suspension and ending the service</h2>
        <p>A school can cancel at any time; the subscription runs until the end of the paid period. We may suspend or end access for serious or repeated breaches of these terms, unpaid invoices after notice, or where required by law. Where possible we will warn the school first and give it a chance to export its data.</p>

        <h2>11. Liability</h2>
        <p>The service is provided &ldquo;as is&rdquo;. To the extent the law allows, we are not liable for indirect or consequential losses, such as lost profits or lost fees, and our total liability for any claim is limited to the subscription fees the school paid in the 12 months before the claim. Nothing in these terms limits liability that cannot be limited under Pakistani law.</p>

        <h2>12. Changes to these terms</h2>
        <p>We may update these terms. We will post the new version here and notify school administrators of important changes at least 15 days before they take effect. Continuing to use the service after that means you accept the new terms.</p>

        <h2>13. Governing law</h2>
        <p>These terms are governed by the laws of Pakistan. Disputes will first be discussed in good faith; if not resolved, they will be heard by the courts at {LEGAL.courts}, Pakistan.</p>

        <h2>14. Contact</h2>
        <p>{LEGAL.owner}, {LEGAL.service}<br />Email: {LEGAL.email}<br />Address: {LEGAL.address}</p>
      </Prose>
    </>
  );
}
