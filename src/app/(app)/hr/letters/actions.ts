"use server";

import { requirePermission } from "@/lib/permissions";
import { sql } from "@/lib/db";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "@/lib/auth";
import { issueDocument } from "@/lib/documents";
import { longDate, pkr } from "@/lib/format";

const schema = z.object({
  kind: z.enum(["offer_letter", "appointment_letter"]),
  employee_id: z.coerce.number().int().optional(),
  candidate_name: z.string().trim(),
  designation: z.string().trim().min(2),
  department: z.string().trim().min(2),
  joining_date: z.iso.date(),
  salary: z.coerce.number().positive(),
  approver: z.string().trim().min(2),
  deadline: z.union([z.literal(""), z.iso.date()]),
});

export async function createLetter(form: FormData) {
  const user = await requireSchoolUser(["hr_officer", "school_admin"]);
  await requirePermission(user, "documents.issue");
  const d = schema.safeParse(Object.fromEntries(form));
  const qs = new URLSearchParams(Object.fromEntries([...form.entries()].filter(([k]) => !k.startsWith("$")).map(([k, v]) => [k, String(v)])));
  if (!d.success || (!d.data.employee_id && d.data.candidate_name.length < 3)) redirect(`/hr/letters?${qs}&error=1`);
  const v = d.data;
  if (v.employee_id && !(await sql`select 1 from employees where id = ${v.employee_id} and school_id = ${user.schoolId}`).length) redirect(`/hr/letters?${qs}&error=1`);
  const data: Record<string, string> = {
    designation: v.designation, department: v.department, joining_date: longDate(v.joining_date), salary: pkr(v.salary), approver: v.approver,
    deadline: v.deadline ? longDate(v.deadline) : "seven days from the date of this letter",
  };
  if (!v.employee_id) Object.assign(data, { employee_name: v.candidate_name, candidate_name: v.candidate_name });
  const name = v.employee_id ? "" : ` · ${v.candidate_name}`;
  const doc = await issueDocument({
    schoolId: user.schoolId, userId: user.id, kind: v.kind, employeeId: v.employee_id || null, data,
    title: `${v.kind === "offer_letter" ? "Offer" : "Appointment"} letter · ${v.designation}${name}`,
  });
  await audit(user, "document.issued", "document", doc.id, { kind: v.kind });
  redirect(`/documents/${doc.serial_no}?new=1`);
}
