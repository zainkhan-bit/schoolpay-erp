import "server-only";
import { sql } from "@/lib/db";

export function auditFilter(sp: Record<string, string | string[] | undefined>) {
  const severity = ["info", "warning", "critical"].includes(String(sp.severity)) ? String(sp.severity) : "";
  const school = Number(sp.school) || 0;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const where = sql`where true ${severity ? sql`and a.severity = ${severity}` : sql``} ${school ? sql`and a.school_id = ${school}` : sql``} ${q ? sql`and (a.action ilike ${"%" + q + "%"} or a.entity ilike ${"%" + q + "%"})` : sql``}`;
  return { severity, school, q, where };
}
