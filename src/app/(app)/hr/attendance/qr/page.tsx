import type { Metadata } from "next";
import { QrAttendance } from "@/components/features/qr-attendance";
import { PageHeader } from "@/components/shell/page-header";
import { requireSchoolUser } from "@/lib/auth";
import { StaffAttendanceTabs } from "../tabs";

export const metadata: Metadata = { title: "QR attendance · School Pay" };

export default async function QrPage({ searchParams }: PageProps<"/hr/attendance/qr">) {
  const user = await requireSchoolUser(["hr_officer", "school_admin"]);
  return (
    <>
      <PageHeader title="QR attendance generation" subtitle="Generate a time-limited attendance session for authorized staff" />
      <StaffAttendanceTabs current="qr" />
      <QrAttendance schoolId={user.schoolId} base="/hr/attendance/qr" campusScope={null} sp={await searchParams} />
    </>
  );
}
