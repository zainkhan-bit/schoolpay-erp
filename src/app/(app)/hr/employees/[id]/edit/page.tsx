import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EmployeeForm } from "@/components/features/employee-form";
import { PageHeader } from "@/components/shell/page-header";
import { saveEmployee } from "@/lib/actions/hr";
import { requireSchoolUser } from "@/lib/auth";
import { loginRoleOptions } from "@/lib/login-roles";
import { getEmployee, listDepartments } from "@/lib/queries/hr";

export const metadata: Metadata = { title: "Edit employee · School Pay" };

export default async function EditEmployeePage({ params }: PageProps<"/hr/employees/[id]/edit">) {
  const user = await requireSchoolUser(["hr_officer", "school_admin"]);
  const e = await getEmployee(user.schoolId, Number((await params).id));
  if (!e) notFound();
  return (
    <>
      <PageHeader title={`Edit ${e.name}`} subtitle={`${e.employee_no} · ${e.designation}`} />
      <EmployeeForm action={saveEmployee.bind(null, e.id)} loginRoles={loginRoleOptions(user.role)} departments={await listDepartments(user.schoolId)} defaults={e} hasLogin={!!e.user_id} cancelHref={`/hr/employees/${e.id}`} />
    </>
  );
}
