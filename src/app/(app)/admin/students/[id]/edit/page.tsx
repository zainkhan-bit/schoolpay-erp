import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StudentForm } from "@/components/features/student-form";
import { PageHeader } from "@/components/shell/page-header";
import { requireSchoolUser } from "@/lib/auth";
import { getStudent, listSectionsWithClass } from "@/lib/queries/students";
import { saveStudent } from "../../actions";

export const metadata: Metadata = { title: "Edit student · School Pay" };

export default async function EditStudentPage({ params }: PageProps<"/admin/students/[id]/edit">) {
  const user = await requireSchoolUser(["school_admin"]);
  const id = Number((await params).id);
  const [s, sections] = await Promise.all([getStudent(user.schoolId, id), listSectionsWithClass(user.schoolId)]);
  if (!s || s.retention_applied_at) notFound();
  const dob = s.date_of_birth ? new Date(s.date_of_birth).toISOString().slice(0, 10) : "";
  return (
    <>
      <PageHeader title="Edit profile" subtitle={`${s.full_name} · ${s.admission_no}`} />
      <StudentForm
        action={saveStudent.bind(null, s.id)}
        sections={sections}
        editing
        cancelHref={`/admin/students/${s.id}`}
        defaults={{
          full_name: s.full_name, gender: s.gender, date_of_birth: dob, section_id: s.section_id, blood_group: s.blood_group, address: s.address, status: s.status,
          guardian_name: s.guardian_name, guardian_relationship: s.guardian_relationship, guardian_phone: s.guardian_phone, guardian_email: s.guardian_email, guardian_cnic: s.guardian_cnic,
        }}
      />
    </>
  );
}
