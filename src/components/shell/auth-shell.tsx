import Link from "next/link";
import type { ReactNode } from "react";

const steps = [
  { label: "Sign in", href: "/login" },
  { label: "Registration", href: "/register" },
  { label: "Account recovery", href: "/forgot-password" },
  { label: "Help", href: "/help" },
];

/** Authentication frame (Figma 49–52): brand rail, form card and a checklist card. */
export function AuthShell({
  title,
  subtitle,
  active,
  checklist,
  children,
}: {
  title: string;
  subtitle: string;
  active?: string;
  checklist?: string[];
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="flex flex-col bg-brand-dark px-6 py-7 text-paper md:w-[300px]">
        <Link href="/" className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-full bg-paper text-[14px] font-bold text-brand">SP</span>
          <span>
            <span className="block text-[22px] leading-[26px] font-bold">School Pay</span>
            <span className="block text-[12px] text-mint/80">School ERP for Pakistan</span>
          </span>
        </Link>
        <p className="mt-10 text-[10px] font-bold tracking-wide text-mint/70 uppercase">Authentication</p>
        <nav aria-label="Authentication" className="mt-3">
          <ul className="flex flex-col gap-[6px]">
            {steps.map((s) => (
              <li key={s.href}>
                <Link
                  href={s.href}
                  aria-current={active === s.href ? "page" : undefined}
                  className={`flex h-10 items-center gap-2 rounded-12 px-3 text-[13px] ${active === s.href ? "bg-paper/15 font-bold" : "text-paper/80 hover:bg-paper/10"}`}
                >
                  <span aria-hidden className={`size-2 rounded-full ${active === s.href ? "bg-mint" : "bg-paper/30"}`} />
                  {s.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="mt-auto hidden pt-10 text-[12px] text-paper/70 md:block">
          <p className="font-bold text-paper">One workspace for every role</p>
          <p className="mt-1">Admissions, fees, attendance, results and transport — for school staff, parents and students.</p>
        </div>
      </aside>
      <main id="main" className="flex-1 px-4 py-8 md:px-12 md:py-14">
        <div className="mx-auto max-w-[880px]">
          <p className="text-[11px] font-bold text-brand uppercase">Authentication / Workspace</p>
          <h1 className="mt-2 text-[30px] font-bold text-ink">{title}</h1>
          <p className="mt-[6px] text-[12px] text-muted">{subtitle}</p>
          <div className={`mt-6 grid gap-4 ${checklist ? "lg:grid-cols-[minmax(0,1fr)_300px]" : ""}`}>
            <section className="rounded-16 border border-line bg-paper p-6 shadow-card">{children}</section>
            {checklist && (
              <section className="h-fit rounded-16 border border-line bg-paper p-6 shadow-card">
                <h2 className="text-[18px] font-bold text-ink">Workflow checklist</h2>
                <p className="mt-1 text-[11px] text-muted">Required checks and next actions</p>
                <ol className="mt-4 flex flex-col gap-3">
                  {checklist.map((c, i) => (
                    <li key={c} className="flex items-center gap-3 text-[12px] font-bold text-ink">
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-mint text-[11px] text-brand">{i + 1}</span>
                      {c}
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>
          <p className="mt-6 text-[11px] text-muted">Need help? Contact your school administrator.</p>
        </div>
      </main>
    </div>
  );
}
