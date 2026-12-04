import type { Metadata } from "next";
import { ComplaintsBoard } from "@/components/features/complaints-board";
import { PageHeader } from "@/components/shell/page-header";
import { requireSchoolUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Complaints · School Pay" };

export default async function AdminComplaints({ searchParams }: PageProps<"/admin/complaints">) {
  const user = await requireSchoolUser(["school_admin"]);
  return (
    <>
      <PageHeader title="Teacher and student complaints" subtitle="Review complaints within the school and keep the person who raised them informed" />
      <ComplaintsBoard schoolId={user.schoolId} base="/admin/complaints" sp={await searchParams} />
    </>
  );
}
