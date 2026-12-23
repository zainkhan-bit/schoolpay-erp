import "server-only";
import { sql } from "../db";

export type FamilyHit = { guardian_id: number; guardian_name: string; phone: string; children: string; balance: number };

export async function searchFamilies(schoolId: number, q: string) {
  const term = `%${q.trim()}%`;
  return sql<FamilyHit[]>`
    select g.id as guardian_id, g.name as guardian_name, g.phone,
      string_agg(s.full_name || ' (' || c.name || se.name || ')', ', ' order by s.id) as children,
      coalesce((select sum(i.amount - i.discount + i.fine - i.paid) from invoices i join students s2 on s2.id = i.student_id
                where s2.guardian_id = g.id and i.status in ('unpaid','partial','overdue')), 0) as balance
    from guardians g
    join students s on s.guardian_id = g.id and s.status = 'active'
    left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id
    where g.school_id = ${schoolId}
      and (g.name ilike ${term} or replace(g.phone, ' ', '') ilike ${"%" + q.replace(/\s/g, "") + "%"}
           or exists (select 1 from students s3 where s3.guardian_id = g.id and (s3.full_name ilike ${term} or s3.admission_no ilike ${term})))
    group by g.id order by g.name limit 8`;
}

export type FamilyInvoice = {
  id: number; invoice_no: string; student_id: number; student_name: string; period: string; due_on: Date;
  amount: number; discount: number; fine: number; paid: number; status: string; balance: number;
};

export async function getFamilyAccount(schoolId: number, guardianId: number) {
  const [guardian] = await sql<{ id: number; name: string; phone: string; relationship: string; email: string }[]>`
    select id, name, phone, relationship, email from guardians where id = ${guardianId} and school_id = ${schoolId}`;
  if (!guardian) return null;
  const children = await sql<{ id: number; full_name: string; admission_no: string; class_label: string; balance: number }[]>`
    select s.id, s.full_name, s.admission_no, coalesce(c.name || se.name, '—') as class_label,
      coalesce((select sum(amount - discount + fine - paid) from invoices i where i.student_id = s.id and i.status in ('unpaid','partial','overdue')), 0) as balance
    from students s left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id
    where s.guardian_id = ${guardianId} and s.status = 'active' order by s.id`;
  const invoices = await sql<FamilyInvoice[]>`
    select i.id, i.invoice_no, i.student_id, s.full_name as student_name, i.period, i.due_on, i.amount, i.discount, i.fine, i.paid, i.status,
      (i.amount - i.discount + i.fine - i.paid) as balance
    from invoices i join students s on s.id = i.student_id
    where s.guardian_id = ${guardianId} and i.school_id = ${schoolId} and i.status <> 'void'
    order by i.issued_on desc, s.id, i.id`;
  return { guardian, children, invoices: invoices.slice(0, 18), openInvoices: invoices.filter((i) => ["unpaid", "partial", "overdue"].includes(i.status) && i.balance > 0) };
}

export async function getReceipt(receiptNo: string) {
  const [p] = await sql<{
    receipt_no: string; amount: number; method: string; reference: string; status: string; received_at: Date; gateway: string | null; payment_reference: string | null;
    student_id: number; student_name: string; admission_no: string; class_label: string; guardian_id: number | null; guardian_name: string | null;
    invoice_no: string | null; period: string | null; invoice_balance: number | null; cashier: string | null; school_id: number; school_name: string; school_address: string; school_phone: string;
  }[]>`
    select p.receipt_no, p.amount, p.method, p.reference, p.status, p.received_at, p.gateway, pi.reference as payment_reference,
      s.id as student_id, s.full_name as student_name, s.admission_no, coalesce(c.name || se.name, '—') as class_label,
      g.id as guardian_id, g.name as guardian_name, i.invoice_no, i.period, (i.amount - i.discount + i.fine - i.paid) as invoice_balance,
      u.name as cashier, sc.id as school_id, sc.name as school_name, sc.address as school_address, sc.phone as school_phone
    from payments p join students s on s.id = p.student_id
    left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id
    left join guardians g on g.id = s.guardian_id
    left join invoices i on i.id = p.invoice_id
    left join users u on u.id = p.received_by left join payment_intents pi on pi.id = split_part(p.online_key, ':', 1) and pi.school_id = p.school_id
    join schools sc on sc.id = p.school_id
    where p.receipt_no = ${receiptNo}`;
  return p ?? null;
}

export async function getCounterReceipts(receiptNo: string, schoolId: number, studentId: number) {
  return sql<{ receipt_no: string; amount: number }[]>`
    select p.receipt_no, p.amount from payments p join payments first on first.counter_batch_id = p.counter_batch_id
    where first.receipt_no = ${receiptNo} and first.school_id = ${schoolId} and first.student_id = ${studentId}
      and p.school_id = ${schoolId} and p.student_id = ${studentId} order by p.id`;
}
