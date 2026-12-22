import type postgres from "postgres";
import { schoolBackupScope } from "./backup-scope";

export type Totals = Record<string, string>;
type Db = postgres.Sql | postgres.TransactionSql;

/** The figures that have to match before a restored school may be trusted with fee collection again. Values are text so numerics compare exactly. */
const MEASURES: Record<string, string> = {
  "Current enrollments": "select count(*) from student_enrollments where school_id = $1 and status = 'active'",
  "Active students": "select count(*) from students where school_id = $1 and status = 'active'",
  "Invoices billed": "select coalesce(sum(amount), 0)::numeric(14,2)::text from invoices where school_id = $1 and status <> 'void'",
  "Invoice lines": "select coalesce(sum(l.amount), 0)::numeric(14,2)::text from invoice_lines l join invoices i on i.id = l.invoice_id where i.school_id = $1",
  "Invoice balances due": "select coalesce(sum(amount - discount + fine - paid), 0)::numeric(14,2)::text from invoices where school_id = $1 and status in ('unpaid','partial','overdue')",
  "Balances, invoice by invoice": "select coalesce(md5(string_agg(invoice_no || ':' || status || ':' || (amount - discount + fine - paid)::numeric(14,2), ',' order by invoice_no)), 'none') from invoices where school_id = $1",
  "Payments completed": "select coalesce(sum(amount), 0)::numeric(14,2)::text from payments where school_id = $1 and status = 'completed'",
  "Receipts, one by one": "select coalesce(md5(string_agg(receipt_no || ':' || status || ':' || amount::numeric(14,2), ',' order by receipt_no)), 'none') from payments where school_id = $1",
  "Refunds approved": "select coalesce(sum(amount), 0)::numeric(14,2)::text from refunds where school_id = $1 and status = 'approved'",
  "Cash book balance": "select coalesce(sum(case direction when 'in' then amount else -amount end), 0)::numeric(14,2)::text from cash_book where school_id = $1",
  "Payment attempts still open": "select count(*) from payment_intents where school_id = $1 and status in ('created','processing','review')",
  "Payment exceptions open": "select count(*) from payment_exceptions where school_id = $1 and status = 'open'",
  "Attachments": `select count(*) || ' files, ' || coalesce(md5(string_agg(h, ',' order by h)), 'none') from (
    select encode(sha256(data), 'hex') as h from payment_proofs where school_id = $1
    union all select encode(sha256(f.data), 'hex') from application_files f join applications a on a.id = f.application_id where a.school_id = $1
    union all select encode(sha256(f.data), 'hex') from support_attachments f join support_tickets t on t.id = f.ticket_id where t.school_id = $1) x`,
};

export async function recoveryTotals(db: Db, schoolId: number): Promise<Totals> {
  const out: Totals = {};
  for (const [label, query] of Object.entries(MEASURES)) out[label] = String(Object.values((await db.unsafe(query, [schoolId]))[0])[0]);
  for (const table of Object.keys(schoolBackupScope).sort()) out[`Rows: ${table}`] = String((await db.unsafe(`select count(*)::int as n from "${table}" r where ${schoolBackupScope[table]}`, [schoolId]))[0].n);
  return out;
}

export const differences = (a: Totals, b: Totals) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).map((k) => `${k}: ${a[k] ?? "missing"} became ${b[k] ?? "missing"}`);
