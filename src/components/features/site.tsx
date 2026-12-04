import type { ReactNode } from "react";

export function Hero({ eyebrow, title, body, children }: { eyebrow: string; title: ReactNode; body: ReactNode; children?: ReactNode }) {
  return (
    <section className="mx-auto max-w-[1180px] px-5 pt-16 pb-10">
      <p className="text-[12px] font-bold text-brand uppercase">{eyebrow}</p>
      <h1 className="mt-3 max-w-[760px] text-[40px] leading-[1.1] font-bold text-ink md:text-[52px]">{title}</h1>
      <p className="mt-4 max-w-[640px] text-[16px] text-muted">{body}</p>
      {children && <div className="mt-8 flex flex-wrap gap-3">{children}</div>}
    </section>
  );
}

export function Section({ title, subtitle, children }: { title?: string; subtitle?: string; children: ReactNode }) {
  return (
    <section className="mx-auto max-w-[1180px] px-5 py-10">
      {title && <h2 className="text-[26px] font-bold text-ink">{title}</h2>}
      {subtitle && <p className="mt-2 max-w-[640px] text-[14px] text-muted">{subtitle}</p>}
      <div className={title ? "mt-6" : ""}>{children}</div>
    </section>
  );
}

export function FeatureCard({ title, body, tone = "mint" }: { title: string; body: string; tone?: "mint" | "blue" | "amber" | "coral" }) {
  const dot = { mint: "bg-mint", blue: "bg-blue-soft", amber: "bg-amber-soft", coral: "bg-coral-soft" }[tone];
  return (
    <div className="rounded-16 border border-line bg-paper p-6 shadow-card">
      <span aria-hidden className={`block size-10 rounded-12 ${dot}`} />
      <h3 className="mt-4 text-[16px] font-bold text-ink">{title}</h3>
      <p className="mt-2 text-[13px] text-muted">{body}</p>
    </div>
  );
}

export function Prose({ children }: { children: ReactNode }) {
  return <div className="mx-auto max-w-[760px] space-y-4 px-5 pb-16 text-[14px] leading-relaxed text-ink [&_h2]:mt-8 [&_h2]:text-[20px] [&_h2]:font-bold [&_ul]:list-disc [&_ul]:pl-5 [&_li]:mt-1">{children}</div>;
}
