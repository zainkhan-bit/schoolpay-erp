import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { RouteMap } from "@/components/features/route-map";
import { PageHeader } from "@/components/shell/page-header";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice } from "@/components/ui/form";
import { Tabs } from "@/components/ui/tabs";
import { addStop, moveStop, notifyRouteParents, removeStop, saveRoute } from "@/lib/actions/transport";
import { requireSchoolUser } from "@/lib/auth";
import { pkr } from "@/lib/format";
import { listRoutes } from "@/lib/queries/transport";
import { ConfirmButton } from "@/components/ui/confirm-button";

export const metadata: Metadata = { title: "Routes & stops · School Pay" };
const ERR: Record<string, string> = { code: "Route code: 2–10 letters or numbers.", name: "Give the route a name.", monthly_fee: "Enter the monthly fee.", duplicate: "Another route already uses this code.", pickup_time: "Enter the pickup time.", order: "Pickup time must be later than the previous stop.", in_use: "Students are assigned to this stop. Move them first." };

export default async function RoutesPage({ searchParams }: PageProps<"/transport/routes">) {
  const user = await requireSchoolUser(["transport_manager", "school_admin"]);
  const sp = await searchParams;
  const routes = await listRoutes(user.schoolId);
  const isNew = Boolean(sp.new) || routes.length === 0;
  const r = isNew ? null : routes.find((x) => x.id === Number(sp.route)) ?? routes[0];
  return (
    <>
      <PageHeader title="Routes & stops" subtitle="Plan safe student pickup and drop-off" actions={<ButtonLink href="/transport/routes?new=1" size="sm" variant="secondary">New route</ButtonLink>} />
      <div className="mb-4"><Tabs current={isNew ? "new" : String(r!.id)} items={[...routes.map((x) => ({ label: `${x.code} · ${x.name}`, value: String(x.id), href: `/transport/routes?route=${x.id}` })), { label: "+ New", value: "new", href: "/transport/routes?new=1" }]} /></div>
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Route saved.</Notice></div>}
      {sp.reordered && <div className="mb-4"><Notice>Stops reordered. Pickup times moved with their positions; notify parents when you are done.</Notice></div>}
      {sp.notified && <div className="mb-4"><Notice>Parents on this route have been notified.</Notice></div>}
      <form action={saveRoute}>
        {r && <input type="hidden" name="id" value={r.id} />}
        <BuilderLayout
          summary={[["Students", r?.students ?? 0], ["Capacity", r?.capacity ?? 0], ["Vehicle", r?.vehicle ?? "Not assigned"], ["Driver", r?.driver ?? "—"]]}
          steps={[{ label: "Reorder stops", done: (r?.stops.length ?? 0) > 1 }, { label: "Assign driver", done: Boolean(r?.driver) }, { label: "Review capacity", done: Boolean(r && r.students <= r.capacity) }, { label: "Notify parents", done: Boolean(sp.notified) }]}
          actions={<><ButtonLink href="/transport" variant="secondary">Cancel</ButtonLink>{r && <Button variant="secondary" formAction={notifyRouteParents.bind(null, r.id)}>Notify parents</Button>}<Button>Save route</Button></>}
          preview={r && <Card className="p-6"><CardHeader title="Route schematic" subtitle={r.students > r.capacity ? `Over capacity by ${r.students - r.capacity}` : `${r.capacity - r.students} seats free`} /><div className="mt-4"><RouteMap stops={r.stops} /></div></Card>}
        >
          <Card className="p-6">
            <CardHeader title="Details" subtitle="Review the information before saving." />
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <FormField label="Route code" name="code"><Input id="code" name="code" defaultValue={r?.code ?? ""} placeholder="R-05" required /></FormField>
              <FormField label="Route name" name="name"><Input id="name" name="name" defaultValue={r?.name ?? ""} placeholder="Route A" required /></FormField>
              <FormField label="Monthly fee" name="monthly_fee" hint={r ? pkr(r.monthly_fee) : undefined}><Input id="monthly_fee" name="monthly_fee" inputMode="decimal" defaultValue={r?.monthly_fee ?? 4500} /></FormField>
            </div>
          </Card>
        </BuilderLayout>
      </form>
      {r && (
        <Card className="mt-6 p-6">
          <CardHeader title="Stops" subtitle={`Start: ${r.stops[0]?.name ?? "—"} · End: Main campus`} />
          <ol className="mt-4 divide-y divide-line">
            {r.stops.map((s, i) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-[13px]">
                <span><span className="mr-2 inline-flex size-6 items-center justify-center rounded-full bg-mint text-[11px] font-bold text-brand">{i + 1}</span><span className="font-bold text-ink">{s.name}</span> <span className="text-muted">· pickup {s.pickup_time}</span></span>
                <span className="flex gap-1">
                  <form action={moveStop.bind(null, r.id, s.id, -1)}><Button size="sm" variant="ghost" disabled={i === 0} aria-label={`Move ${s.name} up`}>↑</Button></form>
                  <form action={moveStop.bind(null, r.id, s.id, 1)}><Button size="sm" variant="ghost" disabled={i === r.stops.length - 1} aria-label={`Move ${s.name} down`}>↓</Button></form>
                  <form action={removeStop.bind(null, r.id, s.id)}><ConfirmButton title={`Remove the ${s.name} stop?`} body="Students picked up here will need a new stop." confirmLabel="Remove stop">Remove</ConfirmButton></form>
                </span>
              </li>
            ))}
          </ol>
          <form action={addStop.bind(null, r.id)} className="mt-4 flex flex-wrap items-end gap-2 border-t border-line pt-4">
            <FormField label="Stop" name="stop_name" className="min-w-[220px] flex-1"><Input id="stop_name" name="name" placeholder="Sector G-10" /></FormField>
            <FormField label="Pickup time" name="pickup_time"><Input id="pickup_time" name="pickup_time" type="time" defaultValue="07:15" /></FormField>
            <Button>Add stop</Button>
          </form>
        </Card>
      )}
    </>
  );
}
