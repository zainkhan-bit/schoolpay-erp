import type { Metadata } from "next";
import { Hero, Prose } from "@/components/features/site";

export const metadata: Metadata = { title: "Terms · School Pay" };

export default function Terms() {
  return (
    <>
      <Hero eyebrow="Legal" title="Terms of service" body="The agreement between School Pay and schools using the service." />
      <Prose>
        <h2>The service</h2>
        <p>School Pay provides a hosted school management system. Schools subscribe to a plan, which sets student and campus limits and the modules included.</p>
        <h2>Trials and billing</h2>
        <ul><li>New schools receive a 14-day trial.</li><li>Plans are billed monthly or yearly in advance. Invoices are due within 10 days.</li><li>Unpaid accounts may be suspended after notice. Records are kept and access returns once the account is settled.</li></ul>
        <h2>School responsibilities</h2>
        <ul><li>Keep sign-in details safe and remove staff who leave.</li><li>Have a lawful basis and family consent for the information and messages you send.</li></ul>
        <h2>Data</h2>
        <p>The school owns its data and can export it at any time. When a subscription ends, records are kept for 90 days and then deleted on request.</p>
        <p className="text-muted">These terms are a template for the demo product and should be reviewed by a legal adviser before production use.</p>
      </Prose>
    </>
  );
}
