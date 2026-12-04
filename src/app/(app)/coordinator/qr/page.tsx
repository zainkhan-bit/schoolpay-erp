import type { Metadata } from "next";
import { QrAttendance } from "@/components/features/qr-attendance";
import { PageHeader } from "@/components/shell/page-header";
import { Notice } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { getGrant } from "../grant";

export const metadata: Metadata = { title: "Staff QR attendance · School Pay" };

export default async function CoordinatorQr({ searchParams }: PageProps<"/coordinator/qr">) {
  const user = await requireSchoolUser(["coordinator"]);
  const g = await getGrant(user.id);
  return (
    <>
      <PageHeader title="Staff attendance QR" subtitle={`${g.campus ?? "All campuses"} · staff scan this code from their own account to check in or out`} />
      {g.staff ? <QrAttendance schoolId={user.schoolId} base="/coordinator/qr" campusScope={g.campus_id} sp={await searchParams} />
        : <Notice tone="amber">You don&apos;t have access to staff attendance. Ask the school admin to grant it.</Notice>}
    </>
  );
}
