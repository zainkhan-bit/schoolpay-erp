"use client";

import { useActionState, useMemo, useState } from "react";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { recordPayment, type PaymentState } from "@/lib/actions/fees";

import { allocatePayment } from "@/lib/fees-core";

type Child = { id: number; full_name: string; balance: number };
type Inv = { id: number; student_id: number; invoice_no: string; status: string; period: string; balance: number; due_on: string };

const fmt = (n: number) => `PKR ${n.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;

/** `idempotencyKey` is minted per page render on the server: resubmitting the same form can't record the payment twice. */
export function PaymentForm({ students: children, invoices, defaultStudent, idempotencyKey }: { students: Child[]; invoices: Inv[]; defaultStudent: number; idempotencyKey: string }) {
  const [state, action] = useActionState<PaymentState, FormData>(recordPayment, undefined);
  const [studentId, setStudentId] = useState(defaultStudent);
  const child = children.find((c) => c.id === studentId) ?? children[0];
  const [amount, setAmount] = useState(String(child?.balance ?? 0));
  const [method, setMethod] = useState("cash");
  const value = Number(amount) || 0;
  const open = useMemo(
    () => invoices.filter((i) => i.student_id === studentId && i.balance > 0 && ["unpaid", "partial", "overdue"].includes(i.status)).sort((a, b) => a.due_on.localeCompare(b.due_on) || a.id - b.id),
    [invoices, studentId],
  );
  const appliedTo = open.length ? open[0].period : "—";
  const plan = allocatePayment(open, value);
  const amountError = state?.fieldErrors?.amount ?? (amount && "error" in plan ? plan.error : undefined);
  const after = Math.max(0, (child?.balance ?? 0) - value);
  const e = state?.fieldErrors ?? {};

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="idempotency_key" value={idempotencyKey} />
      <div>
        <h2 className="text-[18px] font-bold text-ink">Record payment</h2>
        <p className="mt-1 text-[11px] text-muted">{child?.full_name} · {appliedTo}</p>
      </div>
      {state?.error && <Notice tone="coral">{state.error}</Notice>}
      <FormField label="Student" name="student_id" error={e.student_id}>
        <Select
          id="student_id"
          name="student_id"
          value={studentId}
          onChange={(ev) => {
            const id = Number(ev.target.value);
            setStudentId(id);
            setAmount(String(children.find((c) => c.id === id)?.balance ?? 0));
          }}
        >
          {children.map((c) => (
            <option key={c.id} value={c.id}>{c.full_name} · {fmt(c.balance)} due</option>
          ))}
        </Select>
      </FormField>
      <FormField label="Amount (PKR)" name="amount" error={amountError}>
        <Input id="amount" name="amount" type="number" min={0.01} step={0.01} value={amount} onChange={(ev) => setAmount(ev.target.value)} aria-invalid={Boolean(amountError)} aria-describedby={amountError ? "amount-error" : undefined} />
      </FormField>
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Method" name="method" error={e.method}>
          <Select id="method" name="method" value={method} onChange={(ev) => setMethod(ev.target.value)}>
            <option value="cash">Cash</option>
            <option value="bank">Bank deposit</option>
            <option value="cheque">Cheque</option>
            <option value="card">Card (POS)</option>
          </Select>
        </FormField>
        <FormField label="Reference" name="reference" error={e.reference}>
          <Input id="reference" name="reference" placeholder={method === "cash" ? "Optional" : "Required"} />
        </FormField>
      </div>

      <div>
        <p className="text-[10px] font-bold text-muted">PAYMENT SUMMARY</p>
        <dl className="mt-3 flex flex-col gap-2 text-[12px]">
          <div className="flex justify-between"><dt className="text-muted">Current balance</dt><dd className="font-bold text-ink">{fmt(child?.balance ?? 0)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted">Payment</dt><dd className="font-bold text-ink">{fmt(value)}</dd></div>
          <div className="flex justify-between border-t border-line pt-2"><dt className="font-bold text-ink">Balance after payment</dt><dd className="text-[16px] font-bold text-brand">{"lines" in plan ? fmt(after) : "—"}</dd></div>
        </dl>
      </div>
      {"lines" in plan && <div className="overflow-x-auto">
        <table aria-label="Invoice allocation" className="w-full text-left text-xs">
          <thead><tr><th>Invoice</th><th>Applied</th><th>Remaining</th></tr></thead>
          <tbody>{plan.lines.map((line) => {
            const invoice = open.find((entry) => entry.id === line.id)!;
            return <tr key={line.id} className="border-t border-line">
              <td className="py-2">{invoice.invoice_no} · {invoice.period}</td><td>{fmt(line.apply)}</td><td>{fmt(invoice.balance - line.apply)}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
      <SubmitButton disabled={!child || "error" in plan} pendingText="Recording…">Record payment</SubmitButton>
      <p className="text-center text-[11px] text-muted">This creates an audit-log entry.</p>
    </form>
  );
}
