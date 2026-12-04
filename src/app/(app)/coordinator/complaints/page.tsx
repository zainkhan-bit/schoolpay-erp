import type { Metadata } from "next";
import { ComplaintsBoard } from "@/components/features/complaints-board";
import { PageHeader } from "@/components/shell/page-header";
import { requireSchoolUser } from "@/lib/auth";
import { getGrant } from "../grant";

export const metadata: Metadata = { title: "Complaints · School Pay" };

export default async function CoordinatorComplaints({ searchParams }: PageProps<"/coordinator/complaints">) {
  const user = await requireSchoolUser(["coordinator"]);
  const g = await getGrant(user.id);
  const kinds = [...(g.staff ? ["teacher"] : []), ...(g.students ? ["student", "parent"] : [])];
  return (
    <>
      <PageHeader title="Complaints" subtitle="Complaints you can review under your assigned operations" />
      <ComplaintsBoard schoolId={user.schoolId} base="/coordinator/complaints" sp={await searchParams} kinds={kinds} />
    </>
  );
}
