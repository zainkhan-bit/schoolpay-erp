import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input, Label, Notice } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { dateTime, pkrExact as pkr, titleCase } from "@/lib/format";
import { findTraces, traceSteps, type Trace } from "@/lib/queries/trace";

export const metadata: Metadata = { title: "Trace a payment · School Pay" };

export default async function TracePayment({ searchParams }: PageProps<"/accountant/reconciliation/trace">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const { q: raw } = await searchParams;
  const q = typeof raw === "string" ? raw.trim().slice(0, 80) : "";
  const found = q ? await findTraces(user.schoolId, q) : [];
  const steps = await Promise.all(found.map((t) => traceSteps(user.schoolId, t)));
  return (
    <>
      <PageHeader title="Trace a payment" subtitle="Follow a payment from the checkout to its receipt, refund and settlement" actions={<ButtonLink href="/accountant/reconciliation" size="sm" variant="secondary">Reconciliation</ButtonLink>} />
      <Card className="p-6">
        <form className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 sm:max-w-[420px]"><Label htmlFor="q">Reference</Label><Input id="q" name="q" defaultValue={q} minLength={3} maxLength={80} required placeholder="Receipt, payment, provider, transfer or invoice number" /></div>
          <button className="h-11 rounded-12 bg-brand px-5 text-[13px] font-bold text-paper">Trace</button>
        </form>
        <p className="mt-3 text-[12px] text-muted">The payment reference starts with SP. Families see it after checkout, and it is printed on the receipt.</p>
      </Card>
      {q && found.length === 0 && <div className="mt-6"><Notice tone="amber">No payment at this school has the reference {q}. If a family sent you this from their bank, ask for the invoice number and try that.</Notice></div>}
      <div className="mt-6 space-y-6">{found.map((t, i) => <TraceCard key={t.attempt_id ?? t.payment_ids[0]} t={t} steps={steps[i]} />)}</div>
    </>
  );
}

function TraceCard({ t, steps }: { t: Trace; steps: Awaited<ReturnType<typeof traceSteps>> }) {
  return (
    <Card className="p-6" data-trace={t.reference ?? t.receipts[0]}>
      <CardHeader title={`${pkr(t.amount)} · ${t.student}`} subtitle={[t.reference ?? t.receipts[0], titleCase(t.gateway), t.mode === "sandbox" ? "sandbox" : t.mode === "demo" ? "demo" : null, t.invoice_no ?? "No invoice", t.admission_no].filter(Boolean).join(" · ")} action={<StatusBadge status={t.status} />} />
      {t.next_check_at && t.status === "processing" && <p className="mt-2 text-[12px] text-muted">The provider is asked again {dateTime(t.next_check_at)}.</p>}
      <ol className="mt-4 divide-y divide-line">
        {steps.map((s, i) => (
          <li key={i} className="grid gap-1 py-3 text-[13px] sm:grid-cols-[170px_1fr]">
            <span className="text-muted">{dateTime(s.at)}</span>
            <span className="min-w-0"><span className={`font-bold ${s.problem ? "text-coral-ink" : "text-ink"}`}>{s.link ? <Link href={s.link} className="hover:text-brand">{s.title}</Link> : s.title}</span>{s.detail && <span className="block break-words text-[12px] text-muted">{s.detail}</span>}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
