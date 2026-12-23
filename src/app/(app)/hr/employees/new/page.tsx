import type { Metadata } from "next";
import { EmployeeForm } from "@/components/features/employee-form";
import { PageHeader } from "@/components/shell/page-header";
import { saveEmployee } from "@/lib/actions/hr";
import { requireSchoolUser } from "@/lib/auth";
import { loginRoleOptions } from "@/lib/login-roles";
import { todayISO } from "@/lib/format";
import { listDepartments } from "@/lib/queries/hr";

export const metadata: Metadata = { title: "Add employee · School Pay" };

export default async function NewEmployeePage() {
  const user = await requireSchoolUser(["hr_officer", "school_admin"]);
  return (
    <>
      <PageHeader title="Add employee" subtitle="Create a staff record and, optionally, a login" />
      <EmployeeForm action={saveEmployee.bind(null, null)} loginRoles={loginRoleOptions(user.role)} departments={await listDepartments(user.schoolId)} defaults={{ joined_on: todayISO() }} cancelHref="/hr/employees" />
    </>
  );
}
