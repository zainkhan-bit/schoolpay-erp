import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/form";
import { completeCheckout } from "@/lib/actions/family";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { demoCheckoutEnabled } from "@/lib/fees-core";
import { pkr } from "@/lib/format";

export const metadata: Metadata = { title: "Payment provider · School Pay" };

/** Stand-in for the provider's hosted payment page. A live integration redirects here from JazzCash/Easypaisa/1LINK and confirms by signed webhook. */
export default async function ProviderPage({ params, searchParams }: PageProps<"/parent/fees/pay/[invoice]/provider">) {
  const user = await requireSchoolUser(["parent"]);
  const { invoice } = await params;
  const intent = String((await searchParams).intent ?? "");
  const [pi] = await sql<{ id: string; amount: number; gateway: string; status: string; school: string }[]>`
    select p.id, p.amount::float, p.gateway, p.status, sc.name as school from payment_intents p join invoices i on i.id = p.invoice_id join schools sc on sc.id = p.school_id
    where p.id = ${intent} and p.created_by = ${user.id} and i.invoice_no = ${invoice}`;
  if (!pi || !demoCheckoutEnabled()) notFound();
  return (
    <div className="mx-auto max-w-[440px] py-6">
      <Card className="p-6">
        <p className="text-[11px] font-bold text-brand uppercase">{pi.gateway} · demo checkout</p>
        <h1 className="mt-2 text-[22px] font-bold text-ink">Pay {pkr(pi.amount)}</h1>
        <p className="mt-1 text-[12px] text-muted">To {pi.school} · Invoice {invoice} · Reference {pi.id.slice(-8).toUpperCase()}</p>
        <div className="mt-4"><Notice tone="blue">Demo provider page. In production the family completes this step on {pi.gateway}’s own site and the school is notified by signed webhook.</Notice></div>
        {pi.status !== "created" ? <div className="mt-4"><Notice tone="amber">This payment session is already {pi.status}.</Notice></div> : (
          <div className="mt-6 grid gap-2">
            <form action={completeCheckout.bind(null, pi.id, "succeeded")}><Button className="w-full">Approve payment</Button></form>
            <form action={completeCheckout.bind(null, pi.id, "failed")}><Button variant="secondary" className="w-full">Simulate a declined payment</Button></form>
            <form action={completeCheckout.bind(null, pi.id, "cancelled")}><Button variant="ghost" className="w-full">Cancel and return to school</Button></form>
            <a href={`/parent/fees/pay/${invoice}/pending?intent=${pi.id}`} className="mt-1 text-center text-[11px] font-bold text-muted underline">Simulate leaving before the bank confirms</a>
          </div>
        )}
      </Card>
    </div>
  );
}
