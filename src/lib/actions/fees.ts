"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "../auth";
import { can } from "../permissions";
import { sql } from "../db";
import { allocatePayment } from "../fees-core";

export type PaymentState = { error?: string; fieldErrors?: Record<string, string[]> } | undefined;

const schema = z.object({
  student_id: z.coerce.number().int().positive("Choose a student."),
  amount: z.coerce.number().positive("Enter an amount greater than zero."),
  method: z.enum(["cash", "bank", "card", "cheque", "online"]),
  reference: z.string().trim().max(60).optional().default(""),
  // One-time key from the form: a double click or a resubmitted page records the payment once.
  idempotency_key: z.string().regex(/^[A-Za-z0-9-]{16,80}$/).optional(),
  back: z.string().optional(),
});

/**
 * Records a counter payment. The amount clears the student's oldest open invoices first;
 * each invoice touched gets its own receipt line, all sharing one receipt number prefix.
 */
export async function recordPayment(_: PaymentState, form: FormData): Promise<PaymentState> {
  const user = await requireSchoolUser(["school_admin", "accountant"]);
  if (!(await can(user, "fees.collect"))) return { error: "Your role cannot collect fees." };
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const d = parsed.data;
  if ((d.method === "bank" || d.method === "cheque" || d.method === "card") && !d.reference) {
    return { fieldErrors: { reference: ["Enter the bank, cheque or card reference."] } };
  }

  const result = await sql.begin(async (tx) => {
    if (d.idempotency_key) {
      const [claimed] = await tx`insert into payment_requests (school_id, key, created_by) values (${user.schoolId}, ${d.idempotency_key}, ${user.id}) on conflict do nothing returning key`;
      if (!claimed) {
        const [prev] = await tx<{ receipt_no: string | null }[]>`select receipt_no from payment_requests where school_id = ${user.schoolId} and key = ${d.idempotency_key}`;
        return prev?.receipt_no ? ({ receipt: prev.receipt_no, replay: true } as const) : ({ error: "This payment is already being recorded." } as const);
      }
    }
    const open = await tx<{ id: number; balance: number }[]>`
      select id, (amount - discount + fine - paid) as balance from invoices
      where student_id = ${d.student_id} and school_id = ${user.schoolId} and status in ('unpaid','partial','overdue')
      order by due_on, id for update`;
    const plan = allocatePayment(open, d.amount);
    if ("error" in plan) {
      // release the key so the corrected form can be submitted again
      if (d.idempotency_key) await tx`delete from payment_requests where school_id = ${user.schoolId} and key = ${d.idempotency_key}`;
      return plan;
    }

    const batchId = randomUUID();
    let first: string | null = null;
    for (const { id: invoiceId, apply } of plan.lines) {
      // One sequence value per receipt: a payment split over several invoices must not reuse the next payment's numbers.
      const [{ n }] = await tx<{ n: number }[]>`select nextval('receipt_no_seq')::int as n`;
      const receiptNo = `RCPT-${String(n).padStart(6, "0")}`;
      first ??= receiptNo;
      const [p] = await tx<{ id: number }[]>`
        insert into payments (school_id, invoice_id, student_id, receipt_no, amount, method, reference, status, received_by, counter_batch_id)
        values (${user.schoolId}, ${invoiceId}, ${d.student_id}, ${receiptNo}, ${apply}, ${d.method}, ${d.reference}, 'completed', ${user.id}, ${batchId})
        returning id`;
      await tx`
        update invoices set paid = paid + ${apply},
          status = case when paid + ${apply} >= amount - discount + fine then 'paid' else 'partial' end
        where id = ${invoiceId}`;
      await tx`
        insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id, created_by)
        values (${user.schoolId}, school_today(${user.schoolId}), ${"Fee receipt " + receiptNo}, 'in', ${apply}, ${d.method === "cash" ? "cash" : "bank"}, 'payment', ${p.id}, ${user.id})`;
    }
    // notify the guardian if they have a portal account
    await tx`
      insert into notifications (user_id, title, body, link)
      select g.user_id, 'Payment received', ${"PKR " + d.amount.toLocaleString() + " received. Receipt " + first}, ${"/receipts/" + first}
      from students s join guardians g on g.id = s.guardian_id where s.id = ${d.student_id} and g.user_id is not null`;
    if (d.idempotency_key) await tx`update payment_requests set receipt_no = ${first} where school_id = ${user.schoolId} and key = ${d.idempotency_key}`;
    return { receipt: first!, replay: false } as const;
  });

  if ("error" in result) return { error: result.error };
  if (result.replay) redirect(`/receipts/${result.receipt}`);
  await audit(user, "payment.recorded", "payment", result.receipt, { student_id: d.student_id, amount: d.amount, method: d.method });
  revalidatePath("/admin/fees");
  revalidatePath("/accountant/collect");
  redirect(`/receipts/${result.receipt}?new=1`);
}
