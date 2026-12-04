import type { Metadata } from "next";
import { ChildSwitcher } from "@/components/features/family-page";
import { FamilyResults } from "@/components/features/family-results";
import { PageHeader } from "@/components/shell/page-header";
import { requireSchoolUser } from "@/lib/auth";
import { resolveChild } from "@/lib/queries/family";

export const metadata: Metadata = { title: "Results & communication · School Pay" };

export default async function ParentResults({ searchParams }: PageProps<"/parent/results">) {
  const user = await requireSchoolUser(["parent"]);
  const { children, child } = await resolveChild(user, (await searchParams).child);
  return (
    <>
      <PageHeader title="Results & communication" subtitle={`Understand performance and stay connected with teachers · ${child.full_name}, ${child.class_label}`} />
      <ChildSwitcher kids={children} current={child.id} base="/parent/results" />
      <FamilyResults user={user} child={child} quick={[
        { label: "Pay fees", note: "Secure checkout", href: `/parent/fees?child=${child.id}` },
        { label: "Message teacher", note: "Open inbox", href: "/inbox" },
        { label: "Attendance", note: "Daily register", href: `/parent/attendance?child=${child.id}` },
        { label: "Child overview", note: "Homework & timetable", href: `/parent/child?child=${child.id}` },
      ]} />
    </>
  );
}
