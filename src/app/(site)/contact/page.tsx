import type { Metadata } from "next";
import { ContactForm } from "@/components/features/contact-form";
import { Hero, Section } from "@/components/features/site";

export const metadata: Metadata = { title: "Contact · School Pay" };

export default async function Contact({ searchParams }: PageProps<"/contact">) {
  const sp = await searchParams;
  return (
    <>
      <Hero eyebrow="Contact" title="Talk to the School Pay team" body="Questions about plans, migration from another system, or support for your school? Send us a message." />
      <Section>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="rounded-16 border border-line bg-paper p-6 shadow-card"><ContactForm kind="contact" sent={!!sp.sent} error={typeof sp.error === "string" ? sp.error : undefined} /></div>
          <div className="rounded-16 border border-line bg-paper p-6 text-[13px] shadow-card">
            <h2 className="text-[16px] font-bold text-ink">Already a customer?</h2>
            <p className="mt-2 text-muted">Sign in and message your school office, or ask your administrator to contact support from their workspace.</p>
            <h2 className="mt-6 text-[16px] font-bold text-ink">Parents</h2>
            <p className="mt-2 text-muted">For fee, attendance or result questions, please contact your child’s school directly. We can’t see or change school records.</p>
          </div>
        </div>
      </Section>
    </>
  );
}
