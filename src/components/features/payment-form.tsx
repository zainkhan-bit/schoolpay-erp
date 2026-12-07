"use client";

import { useActionState, useMemo, useState } from "react";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { recordPayment, type PaymentState } from "@/lib/actions/fees";

type Child = { id: number; full_name: string; balance: number };
type Inv = { id: number; student_id: number; period: string; balance: number; due_on: string };

const fmt = (n: number) => `PKR ${Math.round(n).toLocaleString("en-PK")}`;

/** `idempotencyKey` is minted per page render on the server: resubmitting the same form can't record the payment twice. */
export function PaymentForm({ students: children, invoices, defaultStudent, nextReceipt, idempotencyKey }: { students: Child[]; invoices: Inv[]; defaultStudent: number; nextReceipt: string; idempotencyKey: string }) {
  const [state, action] = useActionState<PaymentState, FormData>(recordPayment, undefined);
  const [studentId, setStudentId] = useState(defaultStudent);
  const child = children.find((c) => c.id === studentId) ?? children[0];
  const [amount, setAmount] = useState(String(child?.balance ?? 0));
  const [method, setMethod] = useState("cash");
  const value = Number(amount) || 0;
  const open = useMemo(
    () => invoices.filter((i) => i.student_id === studentId && i.balance > 0).sort((a, b) => a.due_on.localeCompare(b.due_on)),
    [invoices, studentId],
  );
  const appliedTo = open.length ? open[0].period : "—";
  const after = Math.max(0, (child?.balance ?? 0) - value);
  const tooMuch = value > (child?.balance ?? 0);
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
      <FormField label="Amount (PKR)" name="amount" error={e.amount ?? (tooMuch ? "More than the balance due." : undefined)}>
        <Input id="amount" name="amount" type="number" min={1} step={1} value={amount} onChange={(ev) => setAmount(ev.target.value)} aria-invalid={tooMuch} />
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
          <div className="flex justify-between border-t border-line pt-2"><dt className="font-bold text-ink">Balance after payment</dt><dd className="text-[16px] font-bold text-brand">{fmt(after)}</dd></div>
        </dl>
      </div>
      <div className="rounded-12 bg-mint px-4 py-3">
        <p className="text-[12px] font-bold text-brand-dark">Receipt {nextReceipt} will be issued</p>
        <p className="mt-1 text-[11px] text-muted">Cashier and date are recorded automatically.</p>
      </div>
      <SubmitButton disabled={!child || child.balance <= 0 || tooMuch || value <= 0} pendingText="Recording…">Record payment</SubmitButton>
      <p className="text-center text-[11px] text-muted">This creates an audit-log entry.</p>
    </form>
  );
}
