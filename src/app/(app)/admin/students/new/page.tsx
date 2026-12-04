import type { Metadata } from "next";
import { StudentForm } from "@/components/features/student-form";
import { PageHeader } from "@/components/shell/page-header";
import { requireSchoolUser } from "@/lib/auth";
import { listSectionsWithClass } from "@/lib/queries/students";
import { saveStudent } from "../actions";

export const metadata: Metadata = { title: "Add student · School Pay" };

export default async function NewStudentPage() {
  const user = await requireSchoolUser(["school_admin"]);
  const sections = await listSectionsWithClass(user.schoolId);
  return (
    <>
      <PageHeader title="Add student" subtitle="Create a student record and link a guardian" />
      <StudentForm action={saveStudent.bind(null, null)} sections={sections} cancelHref="/admin/students" />
    </>
  );
}
