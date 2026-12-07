import type { Metadata } from "next";
import Link from "next/link";
import { Hero, Prose } from "@/components/features/site";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Privacy policy · School Pay", description: "How School Pay collects, uses, stores and protects student, family, staff and fee information." };

export default function Privacy() {
  return (
    <>
      <Hero eyebrow="Legal" title="Privacy policy" body={`How ${LEGAL.service} collects, uses, stores and protects information about students, families, staff and schools.`} />
      <Prose>
        <p className="text-muted">Last updated: {LEGAL.updated}</p>
        <p>{LEGAL.service} ({LEGAL.website}) is a school management service for schools in Pakistan, covering admissions, fees, attendance, exams and the family portal. It is operated by {LEGAL.owner} (&ldquo;we&rdquo;, &ldquo;us&rdquo;). This policy explains what information we handle, why, where it is stored and the choices you have.</p>

        <h2>1. Our role</h2>
        <p>Each school that subscribes to {LEGAL.service} decides what it records about its students, families and staff, and why. For that information the school is responsible for the data, and we process it on the school&rsquo;s instructions to provide the service. For our own records, such as school account owners, billing contacts, demo requests and website enquiries, we are responsible for the data.</p>
        <p>If you are a parent, student or staff member, your school is your first point of contact for questions about your records.</p>

        <h2>2. Information we handle</h2>
        <ul>
          <li><strong>Student records:</strong> name, student ID, date of birth, gender, class and section, photo, admission documents, attendance, marks, report cards, timetable and transport details, and notes the school adds.</li>
          <li><strong>Family details:</strong> guardian names, relationship, CNIC where the school collects it, phone and WhatsApp numbers, email and home address.</li>
          <li><strong>Staff details:</strong> name, role, contact details, institutional email, subjects, timetable, leave and payroll records the school enters.</li>
          <li><strong>Fees and payments:</strong> fee structures, invoices, discounts, fines, receipts and payment references. Card and mobile-wallet credentials are entered with the payment provider (for example JazzCash, Easypaisa or a bank) and are never stored by us.</li>
          <li><strong>School subscription:</strong> school name, campuses, plan, billing contact and invoices.</li>
          <li><strong>Account and security data:</strong> email, hashed password, two-step sign-in settings, sign-in times, IP address, device and browser information, and an audit log of changes made.</li>
          <li><strong>Website enquiries:</strong> what you send through the contact, demo, register and admission forms.</li>
        </ul>

        <h2>3. How we use it</h2>
        <ul>
          <li>To provide the service the school has asked for: records, fee collection, receipts, results, attendance and the family portal.</li>
          <li>To send notifications such as fee reminders, receipts, attendance alerts, results and school notices.</li>
          <li>To keep accounts secure: sign-in checks, one-time codes, rate limits, locking accounts after repeated failed attempts, and audit logs.</li>
          <li>To bill schools for their subscription and to provide support.</li>
          <li>To fix problems and improve performance. We do not sell personal information and do not use student data for advertising.</li>
        </ul>

        <h2>4. Notifications by email and WhatsApp</h2>
        <p>Schools can send messages to families and staff by email and, where turned on, by WhatsApp. WhatsApp messages are sent through the WhatsApp Business Platform (Meta) only to numbers that have opted in; it is off by default. Emails are sent through our email provider. Each family can change their notification preferences in the portal or ask the school to stop messages.</p>

        <h2>5. Where data is stored</h2>
        <p>The database is hosted on Supabase in the Mumbai, India region (AWS ap-south-1). The application runs on Vercel, with server functions in the same Mumbai region. Data is encrypted in transit (HTTPS/TLS) and at rest by our hosting providers. Because these servers are outside Pakistan, using {LEGAL.service} involves transferring data to India; we choose providers that apply recognised security standards.</p>

        <h2>6. Service providers</h2>
        <p>We share information only with providers that help us run the service, and only what they need:</p>
        <ul>
          <li>Supabase (database hosting) and Vercel (application hosting).</li>
          <li>Our email delivery provider, and Meta (WhatsApp Business Platform) for opted-in WhatsApp messages.</li>
          <li>Payment providers such as JazzCash, Easypaisa and banks, when a family or school pays online.</li>
          <li>Anthropic, only if a school turns on the optional AI assistant. It receives school totals and percentages, never student names, phone numbers or CNICs, and its drafts are reviewed by a person before use.</li>
        </ul>
        <p>We may also disclose information when required by Pakistani law or a valid order of a court or authority.</p>

        <h2>7. How we protect it</h2>
        <ul>
          <li>Each school&rsquo;s records are kept separate, and staff see only what their role permits.</li>
          <li>Passwords are stored as one-way hashes. Two-step sign-in (authenticator app or email code) is available and can be required by the school.</li>
          <li>Repeated failed sign-ins are rate-limited and lock the account temporarily.</li>
          <li>Payments and receipts cannot be silently edited; changes are recorded in an audit log.</li>
          <li>Database access is restricted to the application and authorised administrators.</li>
        </ul>
        <p>No system is perfectly secure. If we learn of a breach affecting personal information, we will tell the affected schools without undue delay so they can inform families.</p>

        <h2>8. How long we keep it</h2>
        <p>We keep school records for as long as the school&rsquo;s subscription is active. When a subscription ends, the school can export its data; we keep the records for 90 days and then delete them on request or at the end of that period, except where we must keep billing records for tax and accounting law. Backups are overwritten on a rolling basis.</p>

        <h2>9. Children&rsquo;s information</h2>
        <p>Most student records relate to children. They are entered by the school, not collected directly from children, and the school is responsible for having the consent of parents or guardians. Student portal accounts, where a school enables them, show only that student&rsquo;s own records.</p>

        <h2>10. Cookies</h2>
        <p>We use only essential cookies: a secure session cookie to keep you signed in, and a preference cookie that remembers your selected campus. We do not use advertising or third-party tracking cookies.</p>

        <h2>11. Your rights</h2>
        <p>You can ask to see, correct or delete information about you or your child, or to stop notifications. Please contact your school first, since it controls those records and can export or archive them. For information we hold for our own purposes, or if your school cannot help, write to {LEGAL.privacyEmail}. We reply within 30 days.</p>

        <h2>12. Changes to this policy</h2>
        <p>We may update this policy as the service changes. We will post the new version here with a new date and, for important changes, notify school administrators in advance.</p>

        <h2>13. Contact</h2>
        <p>{LEGAL.owner}, {LEGAL.service}<br />Email: {LEGAL.privacyEmail}<br />Address: {LEGAL.address}</p>
        <p>See also our <Link href="/terms" className="font-bold text-brand">terms of service</Link>.</p>
      </Prose>
    </>
  );
}
