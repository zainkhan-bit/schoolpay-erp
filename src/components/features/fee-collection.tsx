import { randomUUID } from "node:crypto";
import Link from "next/link";
import { Avatar } from "@/components/ui/avatar";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty";
import { Input } from "@/components/ui/form";
import { pkr } from "@/lib/format";
import { getFamilyAccount, nextReceiptNo, searchFamilies } from "@/lib/queries/fees";
import { sql } from "@/lib/db";
import { PaymentForm } from "./payment-form";
import { FilterForm } from "@/components/ui/filter-form";

/** "Receive payment" (Figma 10): search a family, review balances, record a payment. */
export async function FeeCollection({ schoolId, basePath, cashierName, q, guardianId, studentId }: {
  schoolId: number; basePath: string; cashierName: string; q?: string; guardianId?: number; studentId?: number;
}) {
  let gid = guardianId;
  if (!gid && studentId) {
    const [r] = await sql<{ guardian_id: number }[]>`select guardian_id from students where id = ${studentId} and school_id = ${schoolId}`;
    gid = r?.guardian_id;
  }
  const hits = q && !gid ? await searchFamilies(schoolId, q) : [];
  if (!gid && hits.length === 1) gid = hits[0].guardian_id;
  const account = gid ? await getFamilyAccount(schoolId, gid) : null;
  const receiptNo = account ? await nextReceiptNo() : "";
  const defaultStudent = studentId ?? account?.children.slice().sort((a, b) => b.balance - a.balance)[0]?.id ?? 0;
  const oldest = account?.invoices.filter((i) => i.balance > 0).sort((a, b) => +new Date(a.due_on) - +new Date(b.due_on))[0];
  const familyName = account ? `${account.guardian.name.split(" ").slice(-1)[0]} family` : "";

  return (
    <>
      <Card className="flex flex-wrap items-center gap-4 p-5">
        <FilterForm action={basePath} wait={600} className="flex min-w-[280px] flex-1 gap-2">
          <label htmlFor="fq" className="sr-only">Search family</label>
          <Input id="fq" name="q" defaultValue={q} placeholder="Search student, admission number or parent phone…" className="h-[50px] max-w-[680px]" />
        </FilterForm>
        <Badge>Cash counter · {cashierName.split(" ")[0]}</Badge>
        <ButtonLink href="/accountant/cash-book" variant="secondary" className="ml-auto">Daily cash book</ButtonLink>
      </Card>

      {!account && (
        <div className="mt-5">
          {q ? (
            hits.length ? (
              <Card className="p-5">
                <p className="text-[12px] font-bold text-muted">{hits.length} matching families</p>
                <ul className="mt-3">
                  {hits.map((h) => (
                    <li key={h.guardian_id}>
                      <Link href={`${basePath}?family=${h.guardian_id}`} className="flex items-center gap-3 border-b border-line py-3 last:border-0 hover:bg-canvas">
                        <Avatar name={h.guardian_name} />
                        <span className="flex-1">
                          <span className="block text-[13px] font-bold text-ink">{h.guardian_name} · {h.phone}</span>
                          <span className="block text-[11px] text-muted">{h.children}</span>
                        </span>
                        <span className={`text-[12px] font-bold ${h.balance > 0 ? "text-[#a23b22]" : "text-brand"}`}>{h.balance > 0 ? `${pkr(h.balance)} due` : "Clear"}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : (
              <EmptyState title="No family found" body="Try the student's name, admission number (e.g. ADM-0241) or the parent's phone number." />
            )
          ) : (
            <EmptyState title="Find a family account" body="Search above to see balances for every child in the family and record a payment." />
          )}
        </div>
      )}

      {account && (
        <div className="mt-5 grid gap-4 xl:grid-cols-[minmax(0,736fr)_minmax(0,400fr)]">
          <Card className="p-5" id="ledger">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[20px] font-bold text-ink">{familyName}</h2>
                <p className="mt-1 text-[12px] text-muted">{account.guardian.name} · {account.guardian.phone}</p>
              </div>
              <Badge>{account.children.length} STUDENT{account.children.length === 1 ? "" : "S"}</Badge>
            </div>
            <ul className="mt-4">
              {account.children.map((c) => (
                <li key={c.id} className="flex items-center gap-3 border-b border-line py-3">
                  <Avatar name={c.full_name} />
                  <div className="flex-1">
                    <Link href={`/admin/students/${c.id}`} className="text-[14px] font-bold text-ink hover:text-brand">{c.full_name}</Link>
                    <p className="text-[11px] text-muted">{c.class_label} · {c.admission_no}</p>
                  </div>
                  <span className={`text-[13px] font-bold ${c.balance > 0 ? "text-[#a23b22]" : "text-muted"}`}>{c.balance > 0 ? `${pkr(c.balance)} due` : "No balance due"}</span>
                </li>
              ))}
            </ul>
            <h3 className="mt-6 text-[16px] font-bold text-ink">Invoices</h3>
            <div className="mt-3 overflow-x-auto rounded-12 border border-line">
              <table className="w-full min-w-[560px] text-[12px]">
                <thead className="bg-canvas text-left text-[10px] font-bold text-muted uppercase">
                  <tr><th className="px-3 py-3">Month</th><th className="px-3">Student</th><th className="px-3 text-right">Billed</th><th className="px-3 text-right">Paid</th><th className="px-3 text-right">Balance</th><th className="px-3">Status</th></tr>
                </thead>
                <tbody>
                  {account.invoices.map((i) => (
                    <tr key={i.id} className="border-t border-line">
                      <td className="px-3 py-3 font-bold">{i.period}</td>
                      <td className="px-3">{i.student_name.split(" ")[0]}</td>
                      <td className="px-3 text-right">{pkr(i.amount - i.discount + i.fine)}</td>
                      <td className="px-3 text-right">{pkr(i.paid)}</td>
                      <td className="px-3 text-right font-bold">{pkr(i.balance)}</td>
                      <td className="px-3"><StatusBadge status={i.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 rounded-12 border border-line bg-canvas p-4">
              <p className="text-[13px] font-bold text-ink">Oldest balance is cleared first</p>
              <p className="mt-1 text-[12px] text-muted">
                {oldest ? `This payment will be applied to ${oldest.student_name}’s ${oldest.period} invoice.` : "There is nothing outstanding on this account."}
              </p>
              <div className="mt-3 flex gap-2">
                {oldest && <Link href={`/invoices/${oldest.invoice_no}`} className="rounded-full bg-paper px-3 py-1 text-[10px] font-bold text-brand ring-1 ring-line">Print challan</Link>}
                <Link href={`${basePath}?family=${account.guardian.id}#ledger`} className="rounded-full bg-paper px-3 py-1 text-[10px] font-bold text-brand ring-1 ring-line">Open ledger</Link>
              </div>
            </div>
          </Card>
          <Card className="h-fit p-5">
            <PaymentForm
              key={account.guardian.id}
              students={account.children.map((c) => ({ id: c.id, full_name: c.full_name, balance: Number(c.balance) }))}
              invoices={account.invoices.map((i) => ({ id: i.id, student_id: i.student_id, period: i.period, balance: Number(i.balance), due_on: new Date(i.due_on).toISOString() }))}
              defaultStudent={defaultStudent}
              nextReceipt={receiptNo}
              idempotencyKey={randomUUID()}
            />
          </Card>
        </div>
      )}
    </>
  );
}
