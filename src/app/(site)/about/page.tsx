import type { Metadata } from "next";
import { FeatureCard, Hero, Section } from "@/components/features/site";

export const metadata: Metadata = { title: "About · School Pay" };

export default function About() {
  return (
    <>
      <Hero eyebrow="About" title="Less paperwork, more teaching" body="School Pay started as a semester project to solve a familiar problem: fee registers, attendance sheets and result cards that live in different places and never agree." />
      <Section title="What we believe">
        <div className="grid gap-4 md:grid-cols-3">
          <FeatureCard title="One source of truth" body="A fee paid at the counter, online or by bank transfer shows up in the same family account, the same day." />
          <FeatureCard title="Families deserve clarity" body="Parents should see exactly what is due, what was paid and how their child is doing, without calling the office." tone="blue" />
          <FeatureCard title="Records must be trustworthy" body="Every change is attributable, documents can be verified, and each school’s data stays its own." tone="amber" />
        </div>
      </Section>
    </>
  );
}
