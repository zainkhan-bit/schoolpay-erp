import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getGeofences } from "@/lib/queries/staff-attendance";
import { ScanForm } from "./scan-form";

export const metadata: Metadata = { title: "QR scanner · School Pay" };
const ERR: Record<string, string> = {
  invalid: "That code isn’t a valid attendance session for your school.", expired: "This session has expired or was invalidated. Ask for the current code.",
  location: "Location permission is required at this campus. Allow location and try again.", outside: "You appear to be outside the campus attendance radius.",
  mode_in: "This session only records check-out. Check in first.", mode_out: "This session only records check-in.", done: "You’ve already checked out today.", not_staff: "Your account isn’t linked to an employee record.",
};

export default async function ScanPage({ searchParams }: PageProps<"/my-attendance/scan">) {
  const user = await requireSchoolUser();
  const sp = await searchParams;
  const code = typeof sp.code === "string" ? sp.code : "";
  const [q] = code ? await sql<{ campus_id: number | null; campus: string | null; mode: string; expires_at: string }[]>`
    select q.campus_id, c.name as campus, q.mode, q.expires_at::text from qr_sessions q left join campuses c on c.id = q.campus_id where q.code = ${code} and q.school_id = ${user.schoolId}` : [];
  const needsLocation = q?.campus_id ? Boolean((await getGeofences(user.schoolId))[q.campus_id]) : false;
  return (
    <>
      <PageHeader title="QR scanner" subtitle="Scan the school-issued QR code and verify your location when required" />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Scan failed."}{sp.d ? ` (about ${sp.d} m away)` : ""}</Notice></div>}
      <Card className="max-w-[640px] p-6">
        <CardHeader title={q ? `${q.campus ?? "Campus"} attendance` : "Scan or enter the code"} subtitle={needsLocation ? "This campus checks your location against its attendance radius" : "Point your phone camera at the code at the gate, or type the code shown under it"} />
        <ScanForm code={code} needsLocation={needsLocation} />
      </Card>
    </>
  );
}
