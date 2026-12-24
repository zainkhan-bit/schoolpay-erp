import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SubmitButton } from "@/components/ui/submit";
import { finishWelcome } from "@/lib/actions/account";
import { requireUser } from "@/lib/auth";
import { roleConfig } from "@/lib/roles";

export const metadata: Metadata = { title: "Welcome · School Pay" };

export default async function Welcome() {
  const user = await requireUser();
  const cfg = roleConfig[user.role];
  const modules = cfg.nav.flatMap((g) => g.items).filter((i) => i.href !== cfg.home).slice(0, 6);
  const steps = [
    ...(user.canRecover ? [] : [{ title: "Verify a personal email", body: "Your school login is only for signing in. A personal email lets you reset a forgotten password yourself.", href: "/account#email", cta: "Add personal email" }]),
    { title: "Review your profile", body: "Check your name, phone and language, and set a strong password.", href: "/account", cta: "Open profile" },
    { title: "Explore your modules", body: `As ${cfg.label.toLowerCase()} you can open: ${modules.map((m) => m.label).join(", ")}.`, href: modules[0]?.href ?? cfg.home, cta: "Open first module" },
    { title: "Get help with your first task", body: "Read short answers or raise a support request if something doesn’t look right.", href: "/support", cta: "Open help" },
  ];
  return (
    <>
      <PageHeader title={`Welcome, ${user.name.split(" ")[0]}`} subtitle="Complete the steps relevant to your role. You can come back to this page from Help & support." />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((s, i) => (
          <Card key={s.title} className="flex flex-col p-6">
            <span className="flex size-8 items-center justify-center rounded-full bg-mint text-[13px] font-bold text-brand">{i + 1}</span>
            <h2 className="mt-4 text-[16px] font-bold text-ink">{s.title}</h2>
            <p className="mt-2 flex-1 text-[12px] text-muted">{s.body}</p>
            <div className="mt-4"><ButtonLink href={s.href} variant="secondary" size="sm">{s.cta}</ButtonLink></div>
          </Card>
        ))}
      </div>
      <form action={finishWelcome} className="mt-6 flex flex-wrap items-center gap-3">
        <SubmitButton>Go to my workspace</SubmitButton>
        <Link href="/help" className="text-[12px] font-bold text-brand">Open help centre</Link>
      </form>
    </>
  );
}
