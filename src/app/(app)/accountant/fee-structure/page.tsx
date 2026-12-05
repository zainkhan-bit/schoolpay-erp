import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input, Notice, Select } from "@/components/ui/form";
import { Tabs } from "@/components/ui/tabs";
import { deleteFeeLine, saveFeeLine } from "@/lib/actions/finance";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { pkr } from "@/lib/format";
import { ConfirmButton } from "@/components/ui/confirm-button";

export const metadata: Metadata = { title: "Fee structure · School Pay" };
const FREQ = { monthly: "Monthly", termly: "Per term", yearly: "Yearly", once: "One time" } as const;

export default async function FeeStructure({ searchParams }: PageProps<"/accountant/fee-structure">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const sp = await searchParams;
  const classes = await sql<{ id: number; name: string; monthly: number; students: number }[]>`
    select c.id, c.name, coalesce((select sum(amount) from fee_structures f where f.class_id = c.id and f.frequency = 'monthly'),0)::float as monthly,
      (select count(*) from students s join sections se on se.id = s.section_id where se.class_id = c.id and s.status = 'active')::int as students
    from classes c where c.school_id = ${user.schoolId} order by c.grade_level`;
  const cls = classes.find((c) => c.id === Number(sp.class)) ?? classes[0];
  const lines = await sql<{ id: number; name: string; amount: number; frequency: keyof typeof FREQ }[]>`select id, name, amount::float, frequency from fee_structures where class_id = ${cls.id} and school_id = ${user.schoolId} order by frequency, name`;
  const yearly = lines.reduce((a, l) => a + l.amount * (l.frequency === "monthly" ? 12 : l.frequency === "termly" ? 3 : 1), 0);
  return (
    <>
      <PageHeader title="Fee structure" subtitle="Fee heads per class. Monthly heads are billed when invoices are generated." />
      {sp.saved && <div className="mb-4"><Notice>Fee head saved. It applies to the next invoices you generate.</Notice></div>}
      {sp.removed && <div className="mb-4"><Notice>Fee head removed.</Notice></div>}
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">Enter a name (3+ characters) and an amount for the fee head.</Notice></div>}
      <div className="mb-4"><Tabs current={String(cls.id)} items={classes.map((c) => ({ label: c.name, value: String(c.id), href: `/accountant/fee-structure?class=${c.id}` }))} /></div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="p-6">
          <CardHeader title={cls.name} subtitle={`${cls.students} students · ${pkr(cls.monthly)} a month · ${pkr(yearly)} a year`} />
          <div className="mt-4 space-y-2">
            {lines.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center gap-2">
                <form action={saveFeeLine} className="flex flex-1 flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={l.id} /><input type="hidden" name="class_id" value={cls.id} />
                  <Input name="name" defaultValue={l.name} aria-label="Fee head" className="h-9 min-w-[180px] flex-1" />
                  <Input name="amount" defaultValue={l.amount} aria-label="Amount" inputMode="decimal" className="h-9 w-[120px]" />
                  <Select name="frequency" defaultValue={l.frequency} aria-label="Frequency" className="h-9 w-[130px]">{Object.entries(FREQ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
                  <Button size="sm" variant="secondary">Save</Button>
                </form>
                <form action={deleteFeeLine.bind(null, l.id, cls.id)}><ConfirmButton title="Remove this fee line?" body="Future invoices for this class won’t include it. Invoices already issued are not changed." confirmLabel="Remove">Remove</ConfirmButton></form>
              </div>
            ))}
          </div>
          <form action={saveFeeLine} className="mt-6 flex flex-wrap items-center gap-2 border-t border-line pt-4">
            <input type="hidden" name="class_id" value={cls.id} />
            <Input name="name" placeholder="New fee head, e.g. Computer lab" aria-label="New fee head" className="h-9 min-w-[180px] flex-1" />
            <Input name="amount" placeholder="Amount" aria-label="New amount" inputMode="decimal" className="h-9 w-[120px]" />
            <Select name="frequency" defaultValue="monthly" aria-label="New frequency" className="h-9 w-[130px]">{Object.entries(FREQ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
            <Button size="sm">Add</Button>
          </form>
        </Card>
        <Card className="h-fit p-6">
          <CardHeader title="All classes" subtitle="Monthly fee" />
          <ul className="mt-3 divide-y divide-line">{classes.map((c) => <li key={c.id} className="flex justify-between py-2 text-[12px]"><span className="font-bold text-ink">{c.name}</span><span>{pkr(c.monthly)}</span></li>)}</ul>
        </Card>
      </div>
    </>
  );
}
