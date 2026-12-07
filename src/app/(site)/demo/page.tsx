import type { Metadata } from "next";
import { ContactForm } from "@/components/features/contact-form";
import { Hero, Section } from "@/components/features/site";

export const metadata: Metadata = { title: "Book a demo · School Pay", description: "Book a free 30-minute School Pay walkthrough for your principal and accounts team." };

const STEPS = [
  ["Book", "Tell us about your school and when suits you."],
  ["We confirm", "We call or email within one working day to fix the time."],
  ["Walkthrough", "30 minutes on video or at your school: admissions, fees, attendance and the parent app."],
];

export default async function Demo({ searchParams }: PageProps<"/demo">) {
  const sp = await searchParams;
  return (
    <>
      <Hero eyebrow="Book a demo" title="See School Pay with your own workflows" body="A free 30-minute walkthrough for your principal and accounts team. Tell us a little about your school and pick a time that suits you." />
      <Section>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="rounded-16 border border-line bg-paper p-6 shadow-card"><ContactForm kind="demo" sent={!!sp.sent} error={typeof sp.error === "string" ? sp.error : undefined} /></div>
          <div className="rounded-16 border border-line bg-paper p-6 text-[13px] shadow-card">
            <h2 className="text-[16px] font-bold text-ink">How it works</h2>
            <ol className="mt-3 space-y-4">
              {STEPS.map(([t, b], i) => (
                <li key={t} className="flex gap-3">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-mint text-[12px] font-bold text-brand">{i + 1}</span>
                  <span><span className="block font-bold text-ink">{t}</span><span className="text-muted">{b}</span></span>
                </li>
              ))}
            </ol>
            <p className="mt-6 text-muted">No payment or card needed. Your school can start a 14-day free trial after the demo.</p>
          </div>
        </div>
      </Section>
    </>
  );
}
