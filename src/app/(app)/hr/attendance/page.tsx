import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { Input, Notice } from "@/components/ui/form";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { saveStaffAttendance } from "@/lib/actions/hr";
import { requireSchoolUser } from "@/lib/auth";
import { longDate, todayISO } from "@/lib/format";
import { getStaffRegister } from "@/lib/queries/hr";
import { StaffAttendanceTabs } from "./tabs";

export const metadata: Metadata = { title: "Staff attendance · School Pay" };
const STATUSES = ["present", "late", "absent", "leave"] as const;

export default async function StaffAttendancePage({ searchParams }: PageProps<"/hr/attendance">) {
  const user = await requireSchoolUser(["hr_officer", "school_admin"]);
  const sp = await searchParams;
  const day = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) && sp.date <= todayISO() ? sp.date : todayISO();
  const rows = await getStaffRegister(user.schoolId, day);
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  return (
    <>
      <PageHeader title="Staff attendance" subtitle={`${longDate(day)} · biometric and QR entries with manual overrides`} />
      <StaffAttendanceTabs current="register" />
      {sp.saved && <div className="mb-4"><Notice>Staff register saved.</Notice></div>}
      <StatGrid>
        <StatCard label="Present" value={count("present")} note={`${count("late")} late`} />
        <StatCard label="Absent" value={count("absent")} tone="coral" />
        <StatCard label="On leave" value={count("leave")} tone="blue" />
        <StatCard label="Not marked" value={rows.filter((r) => !r.status).length} tone="amber" />
      </StatGrid>
      <Card className="mt-6 p-5">
        <CardHeader title="Register" subtitle="Change a status to override the biometric record" action={
          <form action="/hr/attendance" className="flex gap-2"><Input type="date" name="date" defaultValue={day} max={todayISO()} aria-label="Date" className="h-8 text-[11px]" /><button className="h-8 rounded-8 border border-line px-3 text-[11px] font-bold">Go</button></form>
        } />
        <form action={saveStaffAttendance.bind(null, day)}>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[12px]">
              <thead><tr className="bg-canvas text-[10px] font-bold text-muted uppercase"><th className="rounded-l-12 px-4 py-[10px]">Employee</th><th>Department</th><th>Check-in</th><th className="rounded-r-12">Status</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-2"><b className="text-ink">{r.name}</b><br /><span className="text-muted">{r.designation}</span></td>
                    <td className="text-muted">{r.department}</td>
                    <td className="text-muted">{r.check_in ?? "—"} {r.source && r.source !== "biometric" && <Badge tone="gray">{r.source}</Badge>}</td>
                    <td>
                      <fieldset className="flex gap-1" aria-label={`${r.name} status`}>
                        {STATUSES.map((s) => (
                          <label key={s} className="cursor-pointer">
                            <input type="radio" name={`st_${r.id}`} value={s} defaultChecked={r.status === s} className="peer sr-only" />
                            <span className="inline-flex h-7 items-center rounded-full border border-line px-2 text-[10px] font-bold capitalize text-muted peer-checked:border-brand peer-checked:bg-brand peer-checked:text-paper peer-focus-visible:ring-2">{s}</span>
                          </label>
                        ))}
                      </fieldset>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex justify-end"><SubmitButton pendingText="Saving…">Save register</SubmitButton></div>
        </form>
      </Card>
    </>
  );
}
