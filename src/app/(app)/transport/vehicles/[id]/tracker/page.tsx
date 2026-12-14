import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { connectTracker, testTracker } from "@/lib/actions/staff-attendance";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, dateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Vehicle tracker setup · School Pay" };
const ERR: Record<string, string> = { tracker: "Tracker ID must be 6–24 letters, numbers or dashes.", taken: "That tracker is already assigned to another vehicle." };

export default async function TrackerPage({ params, searchParams }: PageProps<"/transport/vehicles/[id]/tracker">) {
  const user = await requireSchoolUser(["transport_manager", "school_admin"]);
  const id = Number((await params).id) || 0;
  const sp = await searchParams;
  const [v] = await sql<{ id: number; reg_no: string; model: string; route: string | null; gps_device_id: string | null; tracker_status: string; tracker_verified_at: string | null; last_ping_at: string | null }[]>`
    select v.id, v.reg_no, v.model, r.name as route, v.gps_device_id, v.tracker_status, v.tracker_verified_at::text, v.verified_ping_at::text as last_ping_at
    from vehicles v left join routes r on r.id = v.route_id where v.id = ${id} and v.school_id = ${user.schoolId}`;
  if (!v) notFound();
  const status = v.tracker_status === "verified" ? "connected" : v.tracker_status === "no_signal" ? "offline" : "not_connected";
  return (
    <>
      <PageHeader title="Vehicle tracker setup" subtitle={`Assign a supported tracker to ${v.reg_no} and confirm it reports positions`} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Please check the form."}</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Tracker assigned. Test it once the device is powered on in the vehicle.</Notice></div>}
      {sp.tested === "verified" && <div className="mb-4"><Notice>Tracker verified: it reported a position in the last 10 minutes.</Notice></div>}
      {sp.tested === "no_signal" && <div className="mb-4"><Notice tone="amber">No recent position from this tracker. Check power and SIM data, then test again. Parents see the last known position meanwhile.</Notice></div>}
      <form action={connectTracker.bind(null, v.id)}>
        <BuilderLayout
          summary={[["Vehicle", `${v.reg_no} · ${v.model}`], ["Route", v.route ?? "Unassigned"], ["Connection status", <StatusBadge key="s" status={status} label={v.tracker_status.replace("_", " ")} />], ["Last position", v.last_ping_at ? ago(v.last_ping_at) : "Never"]]}
          steps={[{ label: "Tracker ID", done: Boolean(v.gps_device_id) }, { label: "Assign to vehicle", done: Boolean(v.gps_device_id) }, { label: "Test tracker", done: v.tracker_status === "verified" }, { label: "Privacy: transport users only", done: true }]}
          actions={<><SubmitButton>Save tracker</SubmitButton><ButtonLink href={`/transport/vehicles?vehicle=${v.id}`} variant="secondary">Back to vehicles</ButtonLink></>}
        >
          <Card className="p-6">
            <CardHeader title="Tracker" subtitle="Only transport staff, the school administrator and parents of assigned students can see this vehicle’s location" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Tracker ID" name="tracker"><Input id="tracker" name="tracker" required defaultValue={v.gps_device_id ?? ""} placeholder="Enter device identifier" /></FormField>
              <FormField label="Vehicle" name="vehicle"><Input id="vehicle" value={v.reg_no} disabled readOnly /></FormField>
            </div>
            <p className="mt-4 text-[11px] text-muted">Verified {v.tracker_verified_at ? dateTime(v.tracker_verified_at) : "never"}.</p>
          </Card>
        </BuilderLayout>
      </form>
      {v.gps_device_id && <form action={testTracker.bind(null, v.id)} className="mt-4"><Button variant="secondary">Test tracker</Button></form>}
    </>
  );
}
