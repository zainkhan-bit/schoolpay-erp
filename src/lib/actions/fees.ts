"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "../auth";
import { sql } from "../db";

export type PaymentState = { error?: string; fieldErrors?: Record<string, string[]> } | undefined;

const schema = z.object({
  student_id: z.coerce.number().int().positive("Choose a student."),
  amount: z.coerce.number().positive("Enter an amount greater than zero."),
  method: z.enum(["cash", "bank", "card", "cheque", "online"]),
  reference: z.string().trim().max(60).optional().default(""),
  back: z.string().optional(),
});

/**
 * Records a counter payment. The amount clears the student's oldest open invoices first;
 * each invoice touched gets its own receipt line, all sharing one receipt number prefix.
 */
export async function recordPayment(_: PaymentState, form: FormData): Promise<PaymentState> {
  const user = await requireSchoolUser(["school_admin", "accountant"]);
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const d = parsed.data;
  if ((d.method === "bank" || d.method === "cheque" || d.method === "card") && !d.reference) {
    return { fieldErrors: { reference: ["Enter the bank, cheque or card reference."] } };
  }

  const result = await sql.begin(async (tx) => {
    const open = await tx<{ id: number; balance: number }[]>`
      select id, (amount - discount + fine - paid) as balance from invoices
      where student_id = ${d.student_id} and school_id = ${user.schoolId} and status in ('unpaid','partial','overdue')
      order by due_on, id for update`;
    const due = open.reduce((s, i) => s + Number(i.balance), 0);
    if (due <= 0) return { error: "This student has no outstanding balance." } as const;
    if (d.amount > due + 0.001) return { error: `The amount is more than the balance of PKR ${due.toLocaleString()}.` } as const;

    const [{ n }] = await tx<{ n: number }[]>`select coalesce(max(nullif(regexp_replace(receipt_no, '\\D', '', 'g'), '')::int), 0) + 1 as n from payments`;
    let remaining = d.amount;
    let first: string | null = null;
    let k = 0;
    for (const inv of open) {
      if (remaining <= 0) break;
      const apply = Math.min(remaining, Number(inv.balance));
      const receiptNo = `RCPT-${String(n + k).padStart(6, "0")}`;
      k++;
      first ??= receiptNo;
      const [p] = await tx<{ id: number }[]>`
        insert into payments (school_id, invoice_id, student_id, receipt_no, amount, method, reference, status, received_by)
        values (${user.schoolId}, ${inv.id}, ${d.student_id}, ${receiptNo}, ${apply}, ${d.method}, ${d.reference}, 'completed', ${user.id})
        returning id`;
      await tx`
        update invoices set paid = paid + ${apply},
          status = case when paid + ${apply} >= amount - discount + fine then 'paid' else 'partial' end
        where id = ${inv.id}`;
      await tx`
        insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id, created_by)
        values (${user.schoolId}, current_date, ${"Fee receipt " + receiptNo}, 'in', ${apply}, ${d.method === "cash" ? "cash" : "bank"}, 'payment', ${p.id}, ${user.id})`;
      remaining -= apply;
    }
    // notify the guardian if they have a portal account
    await tx`
      insert into notifications (user_id, title, body, link)
      select g.user_id, 'Payment received', ${"PKR " + d.amount.toLocaleString() + " received. Receipt " + first}, ${"/receipts/" + first}
      from students s join guardians g on g.id = s.guardian_id where s.id = ${d.student_id} and g.user_id is not null`;
    return { receipt: first! } as const;
  });

  if ("error" in result) return { error: result.error };
  await audit(user, "payment.recorded", "payment", result.receipt, { student_id: d.student_id, amount: d.amount, method: d.method });
  revalidatePath("/admin/fees");
  revalidatePath("/accountant/collect");
  redirect(`/receipts/${result.receipt}?new=1`);
}
