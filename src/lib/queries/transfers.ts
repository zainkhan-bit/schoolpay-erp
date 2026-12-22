import "server-only";
import { sql } from "../db";
import { dateIn, idParam, oneOf, param, readRange, sectionOn, timeIn, type RangeFilter, type SearchParams } from "../school-filters";
import { listClasses, listSectionsWithClass } from "./students";

export const TRANSFER_TYPES = [["incoming", "Incoming (from another school)"], ["outgoing", "Outgoing (left the school)"], ["campus", "Between campuses"]] as const;
/** Transfers have no approval step, so a pending one is a recorded transfer whose effective date hasn't come yet. */
export const TRANSFER_STATUSES = [["pending", "Pending (effective later)"], ["completed", "Completed (in effect)"]] as const;
export const TRANSFER_DATES = [["recorded", "Date recorded"], ["effective", "Effective date"]] as const;

export type TransferFilter = {
  type?: (typeof TRANSFER_TYPES)[number][0]; status?: (typeof TRANSFER_STATUSES)[number][0]; basis: (typeof TRANSFER_DATES)[number][0];
  q?: string; classId?: number; sectionId?: number; range: RangeFilter;
};
export type TransferRow = {
  key: string; student_id: number; student: string; admission_no: string; class_label: string; type: TransferFilter["type"] & string; state: "pending" | "completed";
  from_place: string | null; to_place: string | null; recorded_on: string; effective_on: string; reason: string; dues: number | null; recorded_by: string | null;
};

export async function readTransferFilter(schoolId: number, sp: SearchParams) {
  const [range, classes, sections] = await Promise.all([readRange(schoolId, sp), listClasses(schoolId), listSectionsWithClass(schoolId)]);
  const classId = classes.find((c) => c.id === idParam(sp, "class"))?.id;
  const filter: TransferFilter = {
    type: oneOf(sp, "type", TRANSFER_TYPES.map(([k]) => k)), status: oneOf(sp, "status", TRANSFER_STATUSES.map(([k]) => k)), basis: oneOf(sp, "basis", TRANSFER_DATES.map(([k]) => k)) ?? "recorded",
    q: param(sp, "q")?.slice(0, 80), classId, sectionId: sections.find((s) => s.id === idParam(sp, "section") && (!classId || s.class_id === classId))?.id, range,
  };
  return { filter, classes, sections };
}

/**
 * Three sources make up the list: transfers and withdrawals recorded with a form, students who arrived from another
 * SchoolPay school, and records whose status was set to "transferred" without a transfer form.
 */
function matching(schoolId: number, f: TransferFilter) {
  const { today, timezone } = f.range;
  const like = `%${(f.q ?? "").replace(/[\\%_]/g, "\\$&")}%`;
  return sql`
    with moves as (
      select 't' || t.id as key, t.student_id, case t.kind when 'transfer' then 'campus' else 'outgoing' end as type, a.name as from_place, b.name as to_place,
        t.created_at as recorded_at, t.effective_on, t.reason, t.dues, u.name as recorded_by
      from student_transfers t left join campuses a on a.id = t.from_campus_id left join campuses b on b.id = t.to_campus_id left join users u on u.id = t.created_by
      where t.school_id = ${schoolId}
      union all
      select 'i' || e.id, e.student_id, 'incoming', 'Another school', c.name, e.created_at, s.joined_on, 'Admitted with an existing SchoolPay student ID', null, null
      from enrollment_events e join students s on s.id = e.student_id left join campuses c on c.id = s.campus_id
      where e.school_id = ${schoolId} and e.event = 'transferred_in'
      union all
      select 'o' || e.id, e.student_id, 'outgoing', c.name, null, e.created_at, (e.created_at at time zone ${timezone})::date, coalesce(nullif(s.archive_reason, ''), 'Marked as transferred on the student record'), null, null
      from enrollment_events e join students s on s.id = e.student_id left join campuses c on c.id = s.campus_id
      where e.school_id = ${schoolId} and e.event = 'status_changed' and e.to_status = 'transferred'
        and not exists (select 1 from student_transfers t where t.student_id = e.student_id and t.kind = 'withdrawal' and t.created_at = e.created_at)
    ), found as (
      select m.key, m.student_id, s.full_name as student, s.admission_no, coalesce(c.name || se.name, '—') as class_label, m.type,
        case when m.effective_on > ${today}::date then 'pending' else 'completed' end as state, m.from_place, m.to_place,
        (m.recorded_at at time zone ${timezone})::date::text as recorded_on, m.effective_on::text as effective_on, m.reason, m.dues, m.recorded_by, m.recorded_at, m.effective_on as effective
      from moves m join students s on s.id = m.student_id
      left join sections se on se.id = ${sectionOn(sql`s.id`, sql`(m.recorded_at at time zone ${timezone})::date`, sql`s.section_id`)}
      left join classes c on c.id = se.class_id
      where true ${f.basis === "recorded" ? timeIn(sql`m.recorded_at`, f.range) : dateIn(sql`m.effective_on`, f.range)}
        ${f.type ? sql`and m.type = ${f.type}` : sql``}
        ${f.status === "pending" ? sql`and m.effective_on > ${today}::date` : f.status === "completed" ? sql`and m.effective_on <= ${today}::date` : sql``}
        ${f.classId ? sql`and c.id = ${f.classId}` : sql``} ${f.sectionId ? sql`and se.id = ${f.sectionId}` : sql``}
        ${f.q ? sql`and (s.full_name ilike ${like} or s.admission_no ilike ${like})` : sql``})`;
}

export type TransferTotals = { count: number; incoming: number; outgoing: number; campus: number; pending: number };

export async function listTransfers(schoolId: number, f: TransferFilter, opts: { page?: number; pageSize?: number } = {}) {
  const pageSize = opts.pageSize ?? 25;
  const [totals] = await sql<TransferTotals[]>`${matching(schoolId, f)}
    select count(*)::int as count, count(*) filter (where type = 'incoming')::int as incoming, count(*) filter (where type = 'outgoing')::int as outgoing,
      count(*) filter (where type = 'campus')::int as campus, count(*) filter (where state = 'pending')::int as pending from found`;
  const page = Math.min(Math.max(1, opts.page ?? 1), Math.max(1, Math.ceil(totals.count / pageSize)));
  const rows = await sql<TransferRow[]>`${matching(schoolId, f)}
    select key, student_id, student, admission_no, class_label, type, state, from_place, to_place, recorded_on, effective_on, reason, dues, recorded_by
    from found order by ${f.basis === "recorded" ? sql`recorded_at desc` : sql`effective desc`}, key desc limit ${pageSize} offset ${(page - 1) * pageSize}`;
  return { rows, totals, page, pageSize };
}
