import type { Metadata } from "next";
import { StatePage } from "@/components/shell/state-page";
import { ButtonLink } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { connection } from "next/server";
import { asPublic, sql } from "@/lib/db";

export const metadata: Metadata = { title: "Maintenance · School Pay" };

/** Shown when the platform is in maintenance (MAINTENANCE_MODE=1) or the database can't be reached. */
export default async function Maintenance() {
  await connection(); // live status, never prerendered at build time
  const up = await asPublic(() => sql`select 1`).then(() => true, () => false);
  const planned = process.env.MAINTENANCE_MODE === "1";
  return (
    <StatePage eyebrow="Service status" title="We are performing maintenance" body="Some services are temporarily unavailable. Please try again later.">
      <ul className="space-y-2 text-[12px]">
        <li className="flex justify-between"><span className="text-muted">Service status</span><Badge tone={planned || !up ? "amber" : "mint"}>{planned ? "Maintenance" : up ? "Operational" : "Degraded"}</Badge></li>
        <li className="flex justify-between"><span className="text-muted">Estimated restoration</span><span className="font-bold text-ink">No estimate available</span></li>
      </ul>
      <div className="mt-6 flex flex-wrap gap-3"><ButtonLink href="/maintenance">Check status</ButtonLink><ButtonLink href="/" variant="secondary">Back to home</ButtonLink></div>
    </StatePage>
  );
}
