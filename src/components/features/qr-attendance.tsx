import { headers } from "next/headers";
import { BuilderLayout } from "@/components/features/builder";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Notice, Select } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { SubmitButton } from "@/components/ui/submit";
import { generateQr, invalidateQr } from "@/lib/actions/staff-attendance";
import { sql } from "@/lib/db";
import { dateTime, time } from "@/lib/format";
import { listQrSessions, qrSvg } from "@/lib/queries/staff-attendance";

const MODE: Record<string, string> = { check_in: "Check-in only", check_out: "Check-out only", both: "Check-in / check-out" };

/** QR attendance generation (Legacy 03) and session lifecycle (Legacy 05), shared by HR, admins and coordinators. */
export async function QrAttendance({ schoolId, base, campusScope, sp }: { schoolId: number; base: string; campusScope: number | null; sp: Record<string, string | string[] | undefined> }) {
  const campuses = await sql<{ id: number; name: string }[]>`select id, name from campuses where school_id = ${schoolId} and status = 'active' ${campusScope ? sql`and id = ${campusScope}` : sql``} order by is_main desc, name`;
  const sessions = await listQrSessions(schoolId, campusScope);
  const shown = sessions.find((s) => s.id === Number(sp.show) && s.status === "active") ?? sessions.find((s) => s.status === "active");
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  const svg = shown ? await qrSvg(`${origin}/my-attendance/scan?code=${shown.code}`) : null;
  const active = sessions.filter((s) => s.status === "active");
  return (
    <>
      {sp.error && <div className="mb-4"><Notice tone="coral">Choose a campus you manage, a mode and a validity of 5–240 minutes.</Notice></div>}
      {sp.invalidated && <div className="mb-4"><Notice>Session invalidated. The code no longer works.</Notice></div>}
      <form action={generateQr.bind(null, base)} className="mb-6">
        <BuilderLayout
          summary={[["Active sessions", active.length], ["Scans today", sessions.filter((s) => s.created_at.slice(0, 10) === new Date().toISOString().slice(0, 10)).reduce((a, s) => a + s.scans, 0)], ["QR status", shown ? "Generated" : "Not generated"]]}
          steps={[{ label: "Choose campus and mode", done: Boolean(shown) }, { label: "Session validity", done: Boolean(shown) }, { label: "Show code in full screen", done: Boolean(shown) }, { label: "Staff scan from their own account", done: Boolean(shown?.scans) }]}
          actions={<SubmitButton>Generate QR session</SubmitButton>}
          preview={shown && svg ? (
            <Card className="p-6" id="display">
              <CardHeader title="QR display" subtitle={`${shown.campus} · ${MODE[shown.mode]} · expires ${time(shown.expires_at)}`} action={<Button size="sm" variant="danger" formAction={invalidateQr.bind(null, base, shown.id)} formNoValidate>Invalidate session</Button>} />
              <div className="mt-4 flex flex-col items-center gap-3 rounded-16 bg-canvas p-6">
                <div className="rounded-16 bg-paper p-3 shadow-card" dangerouslySetInnerHTML={{ __html: svg }} />
                <p className="text-[12px] text-muted">Staff scan with their phone camera, sign in if asked, and confirm. Code: <span className="font-mono font-bold text-ink">{shown.code}</span></p>
                <a href={`#display`} className="text-[11px] font-bold text-brand">Tip: press F11 to show the code full screen at the gate</a>
              </div>
            </Card>
          ) : null}
        >
          <Card className="p-6">
            <CardHeader title="Generate a time-limited attendance session" subtitle="A new session for a campus invalidates the previous one" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Campus" name="campus_id"><Select id="campus_id" name="campus_id" required>{campuses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></FormField>
              <FormField label="Session mode" name="mode"><Select id="mode" name="mode" defaultValue="both">{Object.entries(MODE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></FormField>
              <FormField label="Valid for" name="minutes"><Select id="minutes" name="minutes" defaultValue="60"><option value="15">15 minutes</option><option value="30">30 minutes</option><option value="60">1 hour</option><option value="120">2 hours</option><option value="240">4 hours</option></Select></FormField>
              <label className="flex items-center gap-2 self-end pb-3 text-[12px] font-bold text-ink"><input type="checkbox" name="scan_out_required" defaultChecked /> Scan-out required</label>
            </div>
          </Card>
        </BuilderLayout>
      </form>
      <Card className="p-6">
        <CardHeader title="QR session lifecycle and expiry" subtitle="Expired or invalidated sessions are never reused" />
        <div className="mt-4"><DataTable rows={sessions} rowKey={(r) => r.id} empty="No sessions yet." columns={[
          { key: "c", header: "Session", cell: (r) => <span><span className="font-bold">{r.campus}</span><br /><span className="text-[11px] text-muted">{MODE[r.mode]} · by {r.by ?? "—"}</span></span> },
          { key: "s", header: "Started", cell: (r) => dateTime(r.created_at) },
          { key: "e", header: "Expires at", cell: (r) => dateTime(r.expires_at) },
          { key: "n", header: "Scans accepted", align: "right", cell: (r) => r.scans },
          { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status === "invalidated" ? "revoked" : r.status} label={r.status} /> },
          { key: "x", header: "", align: "right", cell: (r) => r.status === "active" ? <form action={invalidateQr.bind(null, base, r.id)}><Button size="sm" variant="ghost">Invalidate</Button></form> : null },
        ]} /></div>
      </Card>
    </>
  );
}
