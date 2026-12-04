import type { Metadata } from "next";
import { FamilyResults } from "@/components/features/family-results";
import { PageHeader } from "@/components/shell/page-header";
import { requireSchoolUser } from "@/lib/auth";
import { resolveChild } from "@/lib/queries/family";
import { STUDENT_QUICK } from "@/lib/queries/student-quick";

export const metadata: Metadata = { title: "Results & progress · School Pay" };

export default async function StudentResults() {
  const user = await requireSchoolUser(["student"]);
  const { child: me } = await resolveChild(user);
  return (
    <>
      <PageHeader title="Results & progress" subtitle="See marks, trends and teacher feedback by subject." />
      <FamilyResults user={user} child={me} quick={STUDENT_QUICK} />
    </>
  );
}
