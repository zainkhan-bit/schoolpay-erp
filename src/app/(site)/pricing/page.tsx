import type { Metadata } from "next";
import { Hero, Section } from "@/components/features/site";
import { ButtonLink } from "@/components/ui/button";
import { asPublic, sql } from "@/lib/db";
import { num, pkr } from "@/lib/format";

export const metadata: Metadata = { title: "Pricing · School Pay" };

export default async function Pricing() {
  const plans = await asPublic(() => sql<{ id: number; name: string; price_monthly: number; max_students: number; max_campuses: number; features: string[] }[]>`
    select id, name, price_monthly::float, max_students, max_campuses, features from subscription_plans where is_active order by price_monthly`);
  return (
    <>
      <Hero eyebrow="Pricing" title="Simple monthly plans" body="Every plan starts with a 14-day trial. Pay yearly and save 10%. Prices are in Pakistani rupees." />
      <Section>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {plans.map((p, i) => (
            <div key={p.id} className={`flex flex-col rounded-16 border bg-paper p-6 shadow-card ${i === 1 ? "border-brand" : "border-line"}`}>
              <h2 className="text-[18px] font-bold text-ink">{p.name}</h2>
              <p className="mt-3 text-[28px] font-bold text-ink">{pkr(p.price_monthly)}<span className="text-[12px] font-normal text-muted"> / month</span></p>
              <p className="mt-1 text-[12px] text-muted">Up to {num(p.max_students)} students · {p.max_campuses} campus{p.max_campuses > 1 ? "es" : ""}</p>
              <ul className="mt-4 flex-1 space-y-2 text-[13px] text-ink">{p.features.map((f) => <li key={f} className="flex gap-2"><span className="text-brand">✓</span>{f}</li>)}</ul>
              <div className="mt-6"><ButtonLink href={`/register?plan=${p.id}`} variant={i === 1 ? "primary" : "secondary"} className="w-full">Start trial</ButtonLink></div>
            </div>
          ))}
        </div>
        <p className="mt-6 text-[13px] text-muted">Larger group of schools? <a href="/contact" className="font-bold text-brand">Talk to us</a> about a custom agreement.</p>
      </Section>
    </>
  );
}
