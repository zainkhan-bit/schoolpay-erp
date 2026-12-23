import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { StatCard } from "@/components/ui/stat";
import { Tabs } from "@/components/ui/tabs";
import { createExpense, decideExpense, payExpense, saveApprovalLimits } from "@/lib/actions/finance";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dayMonth, pkr, todayISO } from "@/lib/format";
import { getSetting } from "@/lib/settings";

export const metadata: Metadata = { title: "Expenses · School Pay" };
const CATEGORIES = ["Utilities", "Academics", "Transport fuel", "Maintenance", "Stationery", "IT & software", "Events", "Sports", "Cleaning", "Library", "Office"];
const ERR: Record<string, string> = { category: "Choose a category.", vendor: "Enter the vendor.", amount: "Enter an amount.", spent_on: "Choose the date.", self: "This expense is above the amount an accountant may approve alone. Someone other than the requester has to approve it.", limits: "Enter an amount and a percentage from 0 to 100.", note: "Give a reason when rejecting." };
const TONE: Record<string, "amber" | "blue" | "mint" | "coral"> = { pending: "amber", approved: "blue", paid: "mint", rejected: "coral" };

export default async function ExpensesPage({ searchParams }: PageProps<"/accountant/expenses">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const sp = await searchParams;
  const status = (["pending", "approved", "paid", "rejected", "all"] as const).find((s) => s === sp.status) ?? "all";
  const [k] = await sql<{ month: number; month_n: number; pending: number; pending_n: number; salaries: number; last: number }[]>`
    select coalesce(sum(amount) filter (where spent_on >= date_trunc('month', current_date) and status <> 'rejected' and category <> 'Salaries'),0)::float as month,
      count(*) filter (where spent_on >= date_trunc('month', current_date) and status <> 'rejected' and category <> 'Salaries')::int as month_n,
      coalesce(sum(amount) filter (where status = 'pending'),0)::float as pending, count(*) filter (where status = 'pending')::int as pending_n,
      (select coalesce(sum(ps.net),0) from payslips ps join payroll_runs r on r.id = ps.run_id where r.school_id = ${user.schoolId} and r.created_at >= date_trunc('month', now()) - interval '1 month')::float as salaries,
      coalesce(sum(amount) filter (where spent_on >= date_trunc('month', current_date) - interval '1 month' and spent_on < date_trunc('month', current_date) and status <> 'rejected' and category <> 'Salaries'),0)::float as last
    from expenses where school_id = ${user.schoolId}`;
  const rows = await sql<{ id: number; category: string; vendor: string; description: string; amount: number; spent_on: string; method: string; status: string; decision_note: string; by: string | null }[]>`
    select e.id, e.category, e.vendor, e.description, e.amount::float, e.spent_on::text, e.method, e.status, e.decision_note, u.name as by
    from expenses e left join users u on u.id = e.submitted_by where e.school_id = ${user.schoolId} ${status === "all" ? sql`` : sql`and e.status = ${status}`}
    order by e.status = 'pending' desc, e.spent_on desc, e.id desc limit 60`;
  const limits = await getSetting(user.schoolId, "approvals");
  const variance = k.last ? ((k.month - k.last) / k.last) * 100 : 0;
  const total = k.month + k.salaries;
  return (
    <>
      <PageHeader title="Expenses" subtitle="Operating costs and approvals" />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.submitted && <div className="mb-4"><Notice>Expense submitted for approval.</Notice></div>}
      {sp.approved && <div className="mb-4"><Notice>Expense approved. Pay it when the voucher is ready.</Notice></div>}
      {sp.rejected && <div className="mb-4"><Notice>Expense rejected.</Notice></div>}
      {sp.limits && <div className="mb-4"><Notice>Approval limits saved.</Notice></div>}
      {sp.paid && <div className="mb-4"><Notice>Expense paid and posted to the cash book.</Notice></div>}
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="This month" value={pkr(k.month, { compact: true })} note={`${k.month_n} expenses`} />
        <StatCard label="Pending" value={pkr(k.pending, { compact: true })} note={`${k.pending_n} requests`} tone="amber" />
        <StatCard label="Salaries" value={pkr(k.salaries, { compact: true })} note={total ? `${Math.round((100 * k.salaries) / total)}% of spending` : "No payroll yet"} tone="blue" />
        <StatCard label="Variance" value={`${variance >= 0 ? "+" : ""}${variance.toFixed(1)}%`} note={Math.abs(variance) <= 10 ? "Within target" : "Above target"} tone={Math.abs(variance) <= 10 ? "brand" : "coral"} />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="p-6">
          <CardHeader title="Expense register" subtitle="Vendor, category and status" />
          <div className="mt-4"><Tabs current={status} items={(["all", "pending", "approved", "paid", "rejected"] as const).map((s) => ({ label: s[0].toUpperCase() + s.slice(1), value: s, href: `/accountant/expenses${s === "all" ? "" : `?status=${s}`}` }))} /></div>
          <ul className="mt-4 divide-y divide-line">
            {rows.map((e) => (
              <li key={e.id} className="py-3 text-[13px]">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div><p className="font-bold text-ink">{e.description || e.vendor}</p><p className="text-[12px] text-muted">{pkr(e.amount)} · {e.category} · {e.vendor} · {dayMonth(e.spent_on + "T12:00:00")}{e.by ? ` · by ${e.by}` : ""}{e.decision_note ? ` · ${e.decision_note}` : ""}</p></div>
                  <div className="flex items-center gap-2">
                    <Badge tone={TONE[e.status]}>{e.status}</Badge>
                    {e.status === "approved" && <form action={payExpense.bind(null, e.id)}><Button size="sm">Pay</Button></form>}
                  </div>
                </div>
                {e.status === "pending" && (
                  <form className="mt-2 flex flex-wrap gap-2">
                    <Input name="note" aria-label="Decision note" placeholder="Note (required to reject)" className="h-8 flex-1" />
                    <Button size="sm" formAction={decideExpense.bind(null, e.id, "approved")}>Approve</Button>
                    <Button size="sm" variant="secondary" formAction={decideExpense.bind(null, e.id, "rejected")}>Reject</Button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </Card>
        <div className="space-y-6">
        <Card className="h-fit p-6" id="new">
          <CardHeader title="New expense" subtitle="Goes to approval before payment" />
          <form action={createExpense} className="mt-4 space-y-3">
            <FormField label="Category" name="category"><Select id="category" name="category">{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select></FormField>
            <FormField label="Vendor" name="vendor"><Input id="vendor" name="vendor" required /></FormField>
            <FormField label="Description" name="description"><Input id="description" name="description" /></FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Amount" name="amount"><Input id="amount" name="amount" inputMode="decimal" required /></FormField>
              <FormField label="Date" name="spent_on"><Input id="spent_on" name="spent_on" type="date" max={todayISO()} defaultValue={todayISO()} /></FormField>
            </div>
            <FormField label="Pay by" name="method"><Select id="method" name="method"><option value="bank">Bank transfer</option><option value="cash">Cash</option><option value="cheque">Cheque</option></Select></FormField>
            <Button className="w-full">Submit expense</Button>
          </form>
        </Card>
        {user.role === "school_admin" && (
          <Card className="p-6">
            <CardHeader title="Approval limits" subtitle="What an accountant may approve without a second person. 0 means never." />
            <form action={saveApprovalLimits} className="mt-4 space-y-3">
              <FormField label="Own expense, up to (PKR)" name="expense"><Input id="expense" name="expense" type="number" min={0} defaultValue={limits.expenseSelfLimit} required /></FormField>
              <FormField label="Concession, up to (%)" name="concession"><Input id="concession" name="concession" type="number" min={0} max={100} defaultValue={limits.concessionSelfPercent} required /></FormField>
              <Button size="sm" variant="secondary">Save limits</Button>
            </form>
          </Card>
        )}
        </div>
      </div>
    </>
  );
}
