import type { Metadata } from "next";
import { ContactForm } from "@/components/features/contact-form";
import { Hero, Section } from "@/components/features/site";

export const metadata: Metadata = { title: "Book a demo · School Pay" };

export default async function Demo({ searchParams }: PageProps<"/demo">) {
  const sp = await searchParams;
  return (
    <>
      <Hero eyebrow="Demo" title="See School Pay with your own workflows" body="A 30-minute walkthrough for your principal and accounts team. Tell us a little about your school and we’ll set it up." />
      <Section>
        <div className="max-w-[760px] rounded-16 border border-line bg-paper p-6 shadow-card"><ContactForm kind="demo" sent={!!sp.sent} error={typeof sp.error === "string" ? sp.error : undefined} /></div>
      </Section>
    </>
  );
}
