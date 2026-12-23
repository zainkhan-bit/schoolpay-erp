import type { Metadata } from "next";
import { ChildSwitcher } from "@/components/features/family-page";
import { FamilyResults } from "@/components/features/family-results";
import { PageHeader } from "@/components/shell/page-header";
import { requireSchoolUser } from "@/lib/auth";
import { familyText } from "@/lib/family-language";
import { resolveChild } from "@/lib/queries/family";

export const metadata: Metadata = { title: "Results & communication · School Pay" };

export default async function ParentResults({ searchParams }: PageProps<"/parent/results">) {
  const user = await requireSchoolUser(["parent"]);
  const { t } = familyText(user.locale);
  const { children, child } = await resolveChild(user, (await searchParams).child);
  return (
    <>
      <PageHeader title={t("Results & communication")} subtitle={t("Understand performance and stay connected with teachers · {child}", { child: `${child.full_name}, ${child.class_label}` })} />
      <ChildSwitcher t={t} kids={children} current={child.id} base="/parent/results" />
      <FamilyResults user={user} child={child} quick={[
        { label: t("Pay fees"), note: t("Secure checkout"), href: `/parent/fees?child=${child.id}` },
        { label: t("Message teacher"), note: t("Open inbox"), href: "/inbox" },
        { label: t("Attendance"), note: t("Daily register"), href: `/parent/attendance?child=${child.id}` },
        { label: t("Child overview"), note: t("Homework & timetable"), href: `/parent/child?child=${child.id}` },
      ]} />
    </>
  );
}
