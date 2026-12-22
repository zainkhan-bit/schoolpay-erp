import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, nowMs } from "@/lib/format";
import { SettingsTabs } from "../tabs";

export const metadata: Metadata = { title: "System states · School Pay" };

/** Figma 78: live health of the services each screen depends on, shown with the shared loading / empty / error / success patterns. */
export default async function StatesPage({ searchParams }: PageProps<"/admin/settings/states">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const t0 = nowMs();
  const [h] = await sql<{ devices_down: number; last_sync: string | null; jobs: number; failed_payments: number; pending_gateways: number }[]>`
    select (select count(*) from biometric_devices where school_id = ${user.schoolId} and status <> 'online')::int as devices_down,
      (select max(last_sync_at)::text from biometric_devices where school_id = ${user.schoolId}) as last_sync,
      (select count(*) from notification_jobs where school_id = ${user.schoolId} and status = 'scheduled')::int as jobs,
      (select count(*) from payments where school_id = ${user.schoolId} and status = 'failed' and received_at > now() - interval '7 days')::int as failed_payments,
      (select count(*) from payment_accounts where school_id = ${user.schoolId} and state in ('draft','enabled') and check_state = 'error')::int as pending_gateways`;
  const dbMs = nowMs() - t0;
  const retried = Boolean(sp.retry);
  const states = [
    { name: "Database", state: "success", detail: `Responded in ${dbMs} ms`, fix: null },
    { name: "Biometric sync", state: h.devices_down ? "error" : "success", detail: h.devices_down ? `${h.devices_down} device${h.devices_down > 1 ? "s" : ""} not online · last sync ${h.last_sync ? ago(h.last_sync) : "never"}` : "All devices online", fix: "/admin/devices" },
    { name: "Scheduled notifications", state: h.jobs ? "loading" : "empty", detail: h.jobs ? `${h.jobs} message${h.jobs > 1 ? "s" : ""} queued` : "Nothing queued", fix: "/admin/notifications" },
    { name: "Online payments", state: h.failed_payments || h.pending_gateways ? "error" : "success", detail: `${h.failed_payments} failed in 7 days · ${h.pending_gateways} gateway${h.pending_gateways === 1 ? "" : "s"} with errors`, fix: "/accountant/gateways" },
  ] as const;
  const TONE = { success: "mint", error: "coral", loading: "blue", empty: "gray" } as const;
  return (
    <>
      <PageHeader title="System states" subtitle="Loading, empty, error and success states for the services your school relies on" actions={<ButtonLink href="/admin/settings/states?retry=1" size="sm" variant="secondary">Retry</ButtonLink>} />
      <SettingsTabs current="states" />
      {retried && <p className="mb-4 text-[12px] text-muted">Checked again just now.</p>}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {(["loading", "empty", "error", "success"] as const).map((k) => (
          <Card key={k} className="p-5">
            <div className="flex items-center gap-3">
              {k === "loading" ? <span className="size-8 animate-spin rounded-full border-4 border-line border-t-brand" aria-hidden /> : <span className={`flex size-8 items-center justify-center rounded-full text-[14px] font-bold ${k === "error" ? "bg-coral-soft text-[#a23b22]" : k === "success" ? "bg-mint-soft text-brand" : "bg-canvas text-muted"}`}>{k === "error" ? "!" : k === "success" ? "✓" : "–"}</span>}
              <div><p className="text-[14px] font-bold capitalize text-ink">{k}</p><p className="text-[11px] text-muted">{{ loading: "Skeletons while data loads", empty: "Guidance when there is nothing yet", error: "Plain message with Retry", success: "Confirmation after saving" }[k]}</p></div>
            </div>
          </Card>
        ))}
      </div>
      <Card className="mt-6 p-6">
        <CardHeader title="Service health" subtitle="Each service shown in its current state" />
        <ul className="mt-4 divide-y divide-line">
          {states.map((s) => (
            <li key={s.name} className="flex items-center justify-between gap-3 py-3 text-[13px]">
              <div><p className="font-bold text-ink">{s.name}</p><p className="text-[12px] text-muted">{s.detail}</p></div>
              <div className="flex items-center gap-2"><Badge tone={TONE[s.state]}>{s.state}</Badge>{s.state === "error" && s.fix && <ButtonLink href={s.fix} size="sm" variant="secondary">Fix</ButtonLink>}</div>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
