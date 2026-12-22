import "server-only";
import { createHash } from "node:crypto";
import type { TransactionSql } from "postgres";
import { sql } from "./db";
import * as core from "./import-core";
import type { BalanceData, FeeData, RowState, SchoolSection, SheetKind, StudentData } from "./import-core";
import { closedThrough } from "./month-close";
import { lockPlacements, placementContext } from "./placement";
import { schoolClock } from "./school-filters";
import { readSpreadsheet } from "./spreadsheet";
import { checkLimit } from "./subscription";

/**
 * "Move from Excel". A file becomes a batch, each line a row with a stable reference. Rows are checked as often as needed, an
 * accountant approves the cutover, and then every row is imported in a transaction of its own, so an import that stops half way
 * goes on where it stopped.
 */
type Tx = TransactionSql;
export type BatchSheet = { name: string; kind: SheetKind | "ignore"; headers: string[]; rows: number; columns: Record<string, string> };
export type ClassChoice = { section_id: number } | { create: { class: string; grade: number; section: string } };
export type Batch = {
  id: number; file_name: string; file_hash: string; status: "mapping" | "review" | "approved" | "importing" | "done" | "cancelled"; sheets: BatchSheet[]; classes: Record<string, ClassChoice>;
  cutover_on: string | null; source_total: number | null; approved_total: number | null; approved_students: number | null; approval_note: string; approved_by: number | null; approved_at: string | null; approver: string | null; creator: string | null; created_at: string; finished_at: string | null;
};
export type ImportRow = {
  id: number; sheet: number; row_no: number; kind: SheetKind; source_key: string; source_ref: string; raw: Record<string, string>; data: Partial<StudentData & FeeData & BalanceData>; state: RowState;
  problems: string[]; notes: string[]; decision: Decision | null; match_id: number | null; student_id: number | null; invoice_id: number | null;
};
export type Decision = { action: "create" | "match" | "skip"; reason?: string };
export const OPEN: Batch["status"][] = ["mapping", "review"];

export async function getBatch(schoolId: number, id: number): Promise<Batch | null> {
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const [b] = await sql<Batch[]>`select b.id, b.file_name, b.file_hash, b.status, b.sheets, b.classes, b.cutover_on::text, b.source_total, b.approved_total, b.approved_students, b.approval_note, b.approved_by, b.approved_at::text, a.name as approver, c.name as creator, b.created_at::text, b.finished_at::text
    from import_batches b left join users a on a.id = b.approved_by left join users c on c.id = b.created_by where b.id = ${id} and b.school_id = ${schoolId}`;
  return b ?? null;
}
export const listBatches = (schoolId: number) => sql<{ id: number; file_name: string; status: Batch["status"]; created_at: string; creator: string | null; imported: number; open: number; skipped: number; failed: number; balances: number }[]>`
  select b.id, b.file_name, b.status, b.created_at::text, u.name as creator, r.*, (select coalesce(sum(o.amount), 0) from opening_balances o where o.batch_id = b.id) as balances
  from import_batches b left join users u on u.id = b.created_by cross join lateral (select count(*) filter (where state = 'imported')::int as imported, count(*) filter (where state in ('ready','fix','decide'))::int as open,
    count(*) filter (where state = 'skipped')::int as skipped, count(*) filter (where state = 'failed')::int as failed from import_rows where batch_id = b.id) r
  where b.school_id = ${schoolId} order by b.id desc limit 50`;

export const schoolSections = (schoolId: number, q: Tx | typeof sql = sql) => q<SchoolSection[]>`select se.id, c.id as class_id, c.name as class_name, c.grade_level as grade, se.name from sections se join classes c on c.id = se.class_id where c.school_id = ${schoolId} order by c.grade_level, c.name, se.name`;

/** Stores the file's lines. With `replace`, a corrected file takes the place of the batch's lines and keeps the column choices that still fit. */
export async function startBatch(schoolId: number, userId: number, file: { name: string; bytes: Uint8Array }, replace?: Batch) {
  const tables = readSpreadsheet(file.bytes);
  const hash = createHash("sha256").update(file.bytes).digest("hex");
  const sheets: BatchSheet[] = tables.map((t) => {
    // Two columns with the same heading, or none, still need names of their own.
    const seen = new Map<string, number>();
    const headers = t.rows[0].map((h, i) => { const name = h || `Column ${i + 1}`, n = (seen.get(name) ?? 0) + 1; seen.set(name, n); return n > 1 ? `${name} (${n})` : name; });
    const before = replace?.sheets.find((s) => s.name === t.name), kind = before?.kind ?? core.guessKind(t.name, headers);
    const kept = Object.fromEntries(Object.entries(before?.columns ?? {}).filter(([, h]) => headers.includes(h)));
    return { name: t.name, kind, headers, rows: t.rows.slice(1).filter((r) => r.some(Boolean)).length, columns: { ...(kind === "ignore" ? {} : core.guessColumns(kind, headers)), ...kept } };
  });
  const rows = tables.flatMap((t, sheet) => t.rows.slice(1).map((r, i) => ({ sheet, row_no: i + 2, cells: r })).filter((r) => r.cells.some(Boolean))
    .map((r) => ({ sheet: r.sheet, row_no: r.row_no, raw: Object.fromEntries(sheets[sheet].headers.map((h, c) => [h, r.cells[c] ?? ""])) })));
  return sql.begin(async (tx) => {
    let id = replace?.id;
    if (id) {
      const [held] = await tx`select 1 from import_batches where id = ${id} and school_id = ${schoolId} and status in ('mapping','review') for update`;
      if (!held) return null;
      await tx`delete from import_rows where batch_id = ${id}`;
      await tx`update import_batches set file_name = ${file.name.slice(0, 160)}, file_hash = ${hash}, sheets = ${tx.json(sheets as never)}, status = 'mapping' where id = ${id}`;
    } else [{ id }] = await tx<{ id: number }[]>`insert into import_batches (school_id, file_name, file_hash, sheets, created_by) values (${schoolId}, ${file.name.slice(0, 160)}, ${hash}, ${tx.json(sheets as never)}, ${userId}) returning id`;
    for (let i = 0; i < rows.length; i += 1000) await tx`insert into import_rows (batch_id, school_id, sheet, row_no, kind, raw)
      select ${id!}, ${schoolId}, x.sheet, x.row_no, 'students', x.raw from jsonb_to_recordset(${tx.json(rows.slice(i, i + 1000) as never)}) as x(sheet int, row_no int, raw jsonb)`;
    return id!;
  });
}

const reader = (row: { raw: Record<string, string> }, sheet: BatchSheet) => (key: string) => (sheet.columns[key] ? row.raw[sheet.columns[key]] ?? "" : "").trim();

/** Every way the file writes a class, with the section it was matched to, chosen for it or guessed for it. */
export async function classesInFile(schoolId: number, batch: Batch) {
  const [rows, sections] = await Promise.all([sql<{ sheet: number; raw: Record<string, string> }[]>`select sheet, raw from import_rows where batch_id = ${batch.id} and school_id = ${schoolId}`, schoolSections(schoolId)]);
  const found = new Map<string, { key: string; cls: string; section: string; students: number }>();
  for (const r of rows) {
    const s = batch.sheets[r.sheet];
    if (s?.kind !== "students") continue;
    const get = reader(r, s), cls = get("class"), section = get("section"), key = core.classKey(cls, section);
    if (cls) found.set(key, { key, cls, section, students: (found.get(key)?.students ?? 0) + 1 });
  }
  return { sections, classes: [...found.values()].sort((a, b) => a.key.localeCompare(b.key, "en", { numeric: true })).map((c) => {
    const choice = batch.classes[c.key], auto = core.matchSection(sections, c.cls, c.section);
    const chosen = choice && "section_id" in choice && !sections.some((s) => s.id === choice.section_id) ? undefined : choice;
    return { ...c, guess: core.readClass(c.cls, c.section), choice: chosen ?? (auto ? { section_id: auto.id } : undefined), automatic: !chosen && Boolean(auto) };
  }) };
}

/** Reads and checks every line again. Called after each change of columns, classes or decisions, until the cutover is approved. */
export async function checkBatch(schoolId: number, batch: Batch) {
  const { today } = await schoolClock(schoolId);
  const { sections, classes } = await classesInFile(schoolId, batch);
  const [rows, here, earlier, balances, fees] = await Promise.all([
    sql<ImportRow[]>`select id, sheet, row_no, raw, decision, state from import_rows where batch_id = ${batch.id} and school_id = ${schoolId} order by sheet, row_no`,
    sql<{ id: number; admission_no: string; full_name: string; dob: string | null; label: string; status: string }[]>`select s.id, s.admission_no, s.full_name, s.date_of_birth::text as dob, coalesce(c.name || ' ' || se.name, 'no class') as label, s.status from students s left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id where s.school_id = ${schoolId}`,
    sql<{ source_key: string; batch_id: number; student_id: number | null }[]>`select distinct on (source_key) source_key, batch_id, student_id from import_rows where school_id = ${schoolId} and state = 'imported' and batch_id <> ${batch.id} order by source_key, id`,
    sql<{ student_id: number; amount: number; batch_id: number }[]>`select student_id, amount, batch_id from opening_balances where school_id = ${schoolId}`,
    sql<{ class_id: number; name: string; amount: number; frequency: string }[]>`select class_id, name, amount, frequency from fee_structures where school_id = ${schoolId} and class_id is not null`,
  ]);
  const personKey = (name: string, dob: string | null) => `${core.nameKey(name)}|${dob ?? ""}`, byPerson = new Map(here.map((s) => [personKey(s.full_name, s.dob), s])), hereIds = new Set(here.map((s) => s.id));
  const byNo = new Map(here.map((s) => [s.admission_no.toUpperCase(), s])), done = new Map(earlier.map((e) => [e.source_key, e])), owed = new Map(balances.map((b) => [b.student_id, b]));
  const choices = new Map(classes.map((c) => [c.key, c.choice])), sectionById = new Map(sections.map((s) => [s.id, s]));
  /** The class a key belongs to, by id when it exists and by name when the import will create it. */
  const classOf = (key: string) => { const c = choices.get(key); return !c ? undefined : "create" in c ? `new:${c.create.class.toLowerCase()}` : `id:${sectionById.get(c.section_id)!.class_id}`; };
  const feeClass = (name: string) => {
    const c = core.readClass(name), match = sections.find((s) => s.class_name.toLowerCase() === name.trim().toLowerCase() || s.class_name.toLowerCase() === c.name.toLowerCase() || (c.grade && s.grade === c.grade));
    if (match) return `id:${match.class_id}`;
    const made = classes.find((x) => x.choice && "create" in x.choice && x.choice.create.class.toLowerCase() === c.name.toLowerCase());
    return made ? `new:${c.name.toLowerCase()}` : undefined;
  };

  type Checked = { id: number; ref: string; sheetName: string; row_no: number; kind: SheetKind; key: string; data: object; problems: string[]; notes: string[]; match: number | null; decision: Decision | null; state: RowState };
  const out: Checked[] = [];
  for (const r of rows) {
    const s = batch.sheets[r.sheet];
    if (!s || s.kind === "ignore") continue;
    const get = reader(r, s), missing = core.FIELDS[s.kind].filter((f) => f.required && !s.columns[f.key]).map((f) => `Choose the column for ${f.label.toLowerCase()}.`);
    const read = s.kind === "students" ? core.readStudent(get, today) : s.kind === "fees" ? core.readFee(get) : core.readBalance(get);
    const key = s.kind === "students" ? core.studentKey(read.data as StudentData) : s.kind === "fees" ? core.feeKey(read.data as FeeData) : core.balanceKey(read.data as BalanceData);
    out.push({ id: r.id, ref: get("source_ref") || `${s.name === "CSV" ? "Row" : s.name} ${r.row_no}`, sheetName: s.name, row_no: r.row_no, kind: s.kind, key, data: read.data, problems: missing.length ? missing : read.problems, notes: [], match: null, decision: r.decision, state: "ready" });
  }

  // The same student twice in one file. A row that is skipped doesn't count.
  const active = (r: Checked) => r.decision?.action !== "skip", at = (r: Checked) => `${r.sheetName} ${r.row_no}`;
  const twice = core.duplicates(out.filter(active).map((r) => ({ key: r.key.endsWith(":") ? "" : r.key, row: at(r) })));
  const samePerson = (d: StudentData) => (d.full_name && d.date_of_birth ? `${personKey(d.full_name, d.date_of_birth)}|${core.phoneKey(d.guardian_phone)}` : "");
  const people = core.duplicates(out.filter((r) => r.kind === "students" && active(r)).map((r) => ({ key: samePerson(r.data as StudentData), row: at(r) })));
  const inFile = new Map(out.filter((r) => r.kind === "students" && active(r) && (r.data as StudentData).admission_no).map((r) => [(r.data as StudentData).admission_no.toUpperCase(), r]));
  const monthly = new Map<string, number>(), addFee = (cls: string, amount: number) => monthly.set(cls, (monthly.get(cls) ?? 0) + amount);
  for (const f of fees) if (f.frequency === "monthly") addFee(`id:${f.class_id}`, f.amount);

  for (const r of out) if (r.kind === "fees") {
    const d = r.data as FeeData, cls = feeClass(d.class_key), same = cls?.startsWith("id:") ? fees.find((f) => `id:${f.class_id}` === cls && f.name.toLowerCase() === d.fee_name.toLowerCase()) : undefined;
    if (d.class_key && !cls) r.problems.push(`Class “${d.class_key}” is not in SchoolPay and no student in this file is in it. Add the class first, or skip this line.`);
    if (twice.has(r.key)) r.problems.push(`The same fee is on ${twice.get(r.key)!.filter((x) => x !== at(r)).join(", ")}.`);
    if (same && same.amount === d.amount && same.frequency === d.frequency) { r.state = "skipped"; r.notes.push("This fee is already in the fee structure."); }
    else if (same) r.problems.push(`SchoolPay already has ${same.name} at Rs ${same.amount.toLocaleString("en")} ${same.frequency}. Change it under Fee structure, or correct the file.`);
    else if (cls && d.frequency === "monthly" && active(r)) addFee(cls, d.amount);
  }
  for (const r of out) if (r.kind === "students") {
    const d = r.data as StudentData, cls = d.class_key ? classOf(d.class_key) : undefined, before = done.get(r.key);
    if (d.class_key && !choices.get(d.class_key)) r.problems.push(`Class “${d.class_key}” is not matched to a section. Choose one under Classes.`);
    if (twice.has(r.key)) r.problems.push(`${d.admission_no ? `Admission number ${d.admission_no}` : "The same student"} is also on ${twice.get(r.key)!.filter((x) => x !== at(r)).join(", ")}.`);
    else { const p = people.get(samePerson(d)); if (p) r.problems.push(`The same student is also on ${p.filter((x) => x !== at(r)).join(", ")} with another admission number.`); }
    if (r.problems.length) continue;
    const taken = d.admission_no ? byNo.get(d.admission_no.toUpperCase()) : undefined;
    if (before?.student_id && hereIds.has(before.student_id)) {
      const has = owed.get(before.student_id);
      r.match = before.student_id;
      if ((has?.amount ?? 0) === d.opening_balance) { r.state = "skipped"; r.notes.push(`Already imported in batch ${before.batch_id}.`); }
      else r.problems.push(`This student was imported in batch ${before.batch_id} with an opening balance of Rs ${(has?.amount ?? 0).toLocaleString("en")}. An opening balance can’t be imported twice: correct it on the student’s fee account, then skip this row.`);
    } else if (taken) {
      if (!core.sameName(taken.full_name, d.full_name)) r.problems.push(`Admission number ${d.admission_no} belongs to ${taken.full_name} (${taken.label}) in SchoolPay.`);
      else { r.match = taken.id; r.notes.push(`${taken.full_name}, ${taken.admission_no}, ${taken.label}, is already in SchoolPay.`); r.state = "decide"; }
    } else {
      const like = byPerson.get(personKey(d.full_name, d.date_of_birth));
      if (like) { r.match = like.id; r.notes.push(`${like.full_name}, ${like.admission_no}, ${like.label}, has the same name and date of birth.`); r.state = "decide"; }
    }
    if (r.state === "decide" && r.decision && r.decision.action !== "skip") {
      if (r.decision.action === "create" && taken) { /* the number is taken: only match or skip */ }
      else if (r.decision.action === "match" && d.opening_balance > 0 && owed.has(r.match!)) r.problems.push(`That student already has an opening balance of Rs ${owed.get(r.match!)!.amount.toLocaleString("en")} from batch ${owed.get(r.match!)!.batch_id}. Skip this row.`);
      else r.state = "ready";
    }
    const bill = cls ? monthly.get(cls) ?? 0 : 0;
    if (d.monthly_fee !== null && r.state !== "skipped" && d.monthly_fee !== bill) r.notes.push(`The file says Rs ${d.monthly_fee.toLocaleString("en")} a month. The class’s fee structure is Rs ${bill.toLocaleString("en")}. Add a concession after the import if this student pays less.`);
  }
  // Places in sections that already exist.
  const wanted = new Map<number, Checked[]>();
  for (const r of out) if (r.kind === "students" && active(r) && r.state === "ready" && !r.problems.length && r.decision?.action !== "match") { const c = choices.get((r.data as StudentData).class_key); if (c && "section_id" in c) wanted.set(c.section_id, [...(wanted.get(c.section_id) ?? []), r]); }
  if (wanted.size) for (const s of await sql<{ id: number; label: string; capacity: number; n: number }[]>`select se.id, c.name || ' ' || se.name as label, se.capacity, (select count(*) from students x where x.section_id = se.id and x.status = 'active')::int as n from sections se join classes c on c.id = se.class_id where c.school_id = ${schoolId} and se.id = any(${[...wanted.keys()]}::int[])`)
    for (const r of wanted.get(s.id)!.slice(Math.max(0, s.capacity - s.n))) r.problems.push(`${s.label} has ${s.capacity} places, ${s.n} taken, and this file adds ${wanted.get(s.id)!.length}. Raise the section’s places under Classes, or choose another section.`);

  for (const r of out) if (r.kind === "balances") {
    const d = r.data as BalanceData, no = d.admission_no.toUpperCase(), student = byNo.get(no), row = inFile.get(no);
    if (twice.has(r.key)) r.problems.push(`Admission number ${d.admission_no} is also on ${twice.get(r.key)!.filter((x) => x !== at(r)).join(", ")}.`);
    if (row && (row.data as StudentData).opening_balance > 0) r.problems.push(`${at(row)} already gives this student an opening balance.`);
    if (d.admission_no && !student && !row) r.problems.push(`No student in SchoolPay or in this file has admission number ${d.admission_no}.`);
    if (r.problems.length) continue;
    r.match = student?.id ?? null;
    const has = student && owed.get(student.id);
    if (has?.amount === d.opening_balance) { r.state = "skipped"; r.notes.push(`Already imported in batch ${has.batch_id}.`); }
    else if (has) r.problems.push(`This student already has an opening balance of Rs ${has.amount.toLocaleString("en")} from batch ${has.batch_id}.`);
    else if (d.opening_balance === 0) { r.state = "skipped"; r.notes.push("Nothing is owed."); }
    else if (row && (row.problems.length || row.state === "decide")) r.problems.push(`${at(row)}, this student’s own line, has to be corrected first.`);
  }
  const result = out.map((r) => ({ id: r.id, kind: r.kind, source_key: r.key.slice(0, 300), source_ref: r.ref.slice(0, 120), data: r.data, problems: r.problems, notes: r.notes, match_id: r.match,
    state: r.decision?.action === "skip" ? "skipped" : r.problems.length ? "fix" : r.state }));
  await sql.begin(async (tx) => {
    const [held] = await tx`select 1 from import_batches where id = ${batch.id} and school_id = ${schoolId} and status in ('mapping','review') for update`;
    if (!held) return;
    const unused = batch.sheets.flatMap((s, i) => (s.kind === "ignore" ? [i] : []));
    if (unused.length) await tx`update import_rows set state = 'skipped', problems = '[]', notes = '["This sheet is not imported."]', data = '{}', source_key = '' where batch_id = ${batch.id} and sheet = any(${unused}::int[])`;
    for (let i = 0; i < result.length; i += 1000) await tx`update import_rows r set kind = x.kind, source_key = x.source_key, source_ref = x.source_ref, data = x.data, problems = x.problems, notes = x.notes, match_id = x.match_id, state = x.state, updated_at = now()
      from jsonb_to_recordset(${tx.json(result.slice(i, i + 1000) as never)}) as x(id bigint, kind text, source_key text, source_ref text, data jsonb, problems jsonb, notes jsonb, match_id int, state text) where r.id = x.id and r.batch_id = ${batch.id}`;
  });
}

export type Totals = {
  rows: number; ready: number; fix: number; decide: number; skipped: number; imported: number; failed: number; students: number; new_students: number;
  file_total: number; to_import: number; skipped_total: number; already: number; arrears: number; fees_file: number;
};
/** What the accountant compares with the school's own total. Only sheets that are imported count. */
export async function batchTotals(schoolId: number, batchId: number): Promise<Totals> {
  const [t] = await sql<Totals[]>`
    with r as (select *, coalesce((data->>'opening_balance')::numeric, 0) as bal, notes->>0 like 'Already imported%' as again from import_rows where batch_id = ${batchId} and school_id = ${schoolId} and source_key <> '')
    select count(*)::int as rows, count(*) filter (where state = 'ready')::int as ready, count(*) filter (where state = 'fix')::int as fix, count(*) filter (where state = 'decide')::int as decide, count(*) filter (where state = 'skipped')::int as skipped,
      count(*) filter (where state = 'imported')::int as imported, count(*) filter (where state = 'failed')::int as failed, count(*) filter (where kind = 'students')::int as students,
      count(*) filter (where kind = 'students' and state in ('ready','failed') and coalesce(decision->>'action', 'create') = 'create')::int as new_students, coalesce(sum(bal), 0) as file_total, coalesce(sum(bal) filter (where state in ('ready','failed','imported')), 0) as to_import,
      coalesce(sum(bal) filter (where state = 'skipped' and not coalesce(again, false)), 0) as skipped_total, coalesce(sum(bal) filter (where state = 'skipped' and again), 0) as already,
      count(*) filter (where bal > 0 and state in ('ready','failed','imported'))::int as arrears, count(*) filter (where kind = 'fees' and state = 'ready')::int as fees_file from r`;
  return t;
}

export type ApprovalError = "open_rows" | "date" | "closed_month" | "year" | "total" | "note" | "nothing" | "status" | `limit:${string}`;
/** The accountant confirms the cutover date and that the school's own total agrees with the file. Nothing can change after this. */
export async function approveBatch(schoolId: number, userId: number, batch: Batch, p: { cutoverOn: string; sourceTotal: number; note: string }): Promise<{ ok: true } | { ok: false; error: ApprovalError }> {
  const { today } = await schoolClock(schoolId);
  await checkBatch(schoolId, batch); // someone may have added students or fees since the last look
  const t = await batchTotals(schoolId, batch.id), no = (error: ApprovalError) => ({ ok: false as const, error });
  if (t.fix || t.decide) return no("open_rows");
  if (!t.ready) return no("nothing");
  const [year] = await sql<{ starts_on: string; ends_on: string }[]>`select starts_on::text, ends_on::text from academic_years where school_id = ${schoolId} and is_current order by starts_on desc limit 1`;
  if (!year) return no("year");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.cutoverOn) || Number.isNaN(Date.parse(p.cutoverOn)) || p.cutoverOn > today || p.cutoverOn < year.starts_on) return no("date");
  const closed = await closedThrough(schoolId);
  if (closed && p.cutoverOn <= closed) return no("closed_month");
  if (Math.round(p.sourceTotal * 100) !== Math.round(t.file_total * 100)) return no("total");
  if (t.skipped_total > 0 && p.note.trim().length < 10) return no("note");
  const limit = await checkLimit(schoolId, "students", t.new_students);
  if (t.new_students && !limit.ok) return no(`limit:${limit.message}`);
  const done = await sql`update import_batches set status = 'approved', cutover_on = ${p.cutoverOn}, source_total = ${p.sourceTotal}, approved_total = ${t.to_import}, approved_students = ${t.new_students}, approval_note = ${p.note.trim().slice(0, 500)}, approved_by = ${userId}, approved_at = now()
    where id = ${batch.id} and school_id = ${schoolId} and status in ('mapping','review') returning id`;
  return done.count ? { ok: true } : no("status");
}

/** Accountants approve cutovers. A school with no accountant account of its own leaves it to its administrator. */
export async function mayApprove(user: { schoolId: number; role: string }) {
  if (user.role === "accountant") return true;
  if (user.role !== "school_admin") return false;
  const [a] = await sql`select 1 from users where school_id = ${user.schoolId} and role = 'accountant' and status = 'active' limit 1`;
  return !a;
}

/** Imports rows until the time is up. Call it again until nothing is left: a row is imported in its own transaction, exactly once. */
export async function importSome(schoolId: number, userId: number, batchId: number, ms = 6000) {
  const until = Date.now() + ms;
  const batch = await prepare(schoolId, batchId);
  if (!batch) return null;
  while (Date.now() < until) {
    const [next] = await sql<{ id: number }[]>`select id from import_rows where batch_id = ${batchId} and school_id = ${schoolId} and state = 'ready' order by array_position(array['fees','students','balances'], kind), sheet, row_no limit 1`;
    if (!next) break;
    try { await importRow(schoolId, userId, batch, next.id); } catch (e) {
      // The row's own transaction is undone. The reason is kept with the row, and the others go on.
      await sql`update import_rows set state = 'failed', problems = ${sql.json([reason(e)])}, updated_at = now() where id = ${next.id} and state = 'ready'`;
    }
  }
  const [left] = await sql<{ ready: number; failed: number; imported: number; total: number }[]>`select count(*) filter (where state = 'ready')::int as ready, count(*) filter (where state = 'failed')::int as failed, count(*) filter (where state = 'imported')::int as imported, count(*) filter (where state in ('ready','failed','imported'))::int as total from import_rows where batch_id = ${batchId}`;
  const finished = !left.ready && !left.failed ? await sql`update import_batches set status = 'done', finished_at = now() where id = ${batchId} and status = 'importing' returning id` : null;
  return { ...left, finished: Boolean(finished?.count) };
}
class RowProblem extends Error {}
function reason(e: unknown) {
  if (e instanceof RowProblem) return e.message;
  const c = (e as { constraint_name?: string }).constraint_name;
  if (c === "students_school_id_admission_no_key") return "Another student got this admission number in the meantime.";
  if (c === "opening_balances_school_id_student_id_key") return "This student already has an opening balance.";
  console.error(JSON.stringify({ level: "error", event: "import.row_failed", code: (e as { code?: string }).code ?? "", constraint: c ?? "" }));
  return "This row could not be saved. Try it again. If it fails again, contact SchoolPay support.";
}

/** Marks the batch as running and creates the classes and sections it needs, once. */
async function prepare(schoolId: number, batchId: number) {
  return sql.begin(async (tx) => {
    const [b] = await tx<{ id: number; status: string; classes: Record<string, ClassChoice>; cutover_on: string; file_name: string; approved_by: number }[]>`select id, status, classes, cutover_on::text, file_name, approved_by from import_batches where id = ${batchId} and school_id = ${schoolId} and status in ('approved','importing') for update`;
    if (!b) return null;
    const [ {ready: students} ] = await tx<{ ready: Record<string, number> }[]>`select coalesce(jsonb_object_agg(k, n), '{}') as ready from (select data->>'class_key' as k, count(*)::int as n from import_rows where batch_id = ${batchId} and kind = 'students' and state in ('ready','failed') group by 1) x where k is not null`;
    const sections = await schoolSections(schoolId, tx), classes = { ...b.classes };
    for (const key of Object.keys(students)) {
      const c = classes[key];
      if (c && "section_id" in c) continue;
      if (!c) { // matched by its name
        const [cls, section = ""] = key.split(" · "), s = core.matchSection(sections, cls, section);
        if (s) classes[key] = { section_id: s.id };
        continue;
      }
      const n = c.create, [cl] = await tx<{ id: number }[]>`insert into classes (school_id, name, grade_level) values (${schoolId}, ${n.class}, ${n.grade}) on conflict (school_id, name) do update set name = excluded.name returning id`;
      const [se] = await tx<{ id: number }[]>`insert into sections (class_id, name, capacity) values (${cl.id}, ${n.section || "A"}, ${Math.max(40, students[key])}) on conflict (class_id, name) do update set name = excluded.name returning id`;
      classes[key] = { section_id: se.id };
    }
    await tx`update import_batches set status = 'importing', classes = ${tx.json(classes as never)} where id = ${batchId}`;
    return { ...b, classes };
  });
}

async function importRow(schoolId: number, userId: number, batch: { id: number; classes: Record<string, ClassChoice>; cutover_on: string; file_name: string; approved_by: number }, rowId: number) {
  await sql.begin(async (tx) => {
    await lockPlacements(tx, schoolId);
    const [r] = await tx<ImportRow[]>`select id, kind, data, decision, match_id, source_ref, source_key from import_rows where id = ${rowId} and batch_id = ${batch.id} and state = 'ready' for update`;
    if (!r) return; // another window was faster
    let studentId: number | null = null, invoiceId: number | null = null;
    if (r.kind === "fees") {
      const d = r.data as FeeData, c = core.readClass(d.class_key);
      const [cl] = await tx<{ id: number }[]>`select id from classes where school_id = ${schoolId} and (lower(name) in (${d.class_key.toLowerCase()}, ${c.name.toLowerCase()}) or (${c.grade ?? 0} > 0 and grade_level = ${c.grade ?? 0})) order by lower(name) = ${d.class_key.toLowerCase()} desc, id limit 1`;
      if (!cl) throw new RowProblem(`Class “${d.class_key}” no longer exists.`);
      const [same] = await tx<{ amount: number; frequency: string }[]>`select amount, frequency from fee_structures where class_id = ${cl.id} and school_id = ${schoolId} and lower(name) = ${d.fee_name.toLowerCase()}`;
      if (same && (same.amount !== d.amount || same.frequency !== d.frequency)) throw new RowProblem("The class got this fee with another amount in the meantime.");
      if (!same) await tx`insert into fee_structures (school_id, class_id, name, amount, frequency) values (${schoolId}, ${cl.id}, ${d.fee_name}, ${d.amount}, ${d.frequency})`;
    } else if (r.kind === "students") {
      const d = r.data as StudentData;
      studentId = r.decision?.action === "match" ? r.match_id : await addStudent(tx, schoolId, userId, batch, d);
      if (d.opening_balance > 0) invoiceId = await openingBalance(tx, schoolId, batch, r, studentId!, d.opening_balance);
    } else {
      const d = r.data as BalanceData, [s] = await tx<{ id: number }[]>`select id from students where school_id = ${schoolId} and upper(admission_no) = ${d.admission_no.toUpperCase()}`;
      if (!s) throw new RowProblem(`The student with admission number ${d.admission_no} has not been imported.`);
      studentId = s.id;
      invoiceId = await openingBalance(tx, schoolId, batch, r, s.id, d.opening_balance);
    }
    await tx`update import_rows set state = 'imported', student_id = ${studentId}, invoice_id = ${invoiceId}, problems = '[]', updated_at = now() where id = ${r.id}`;
  });
}

async function addStudent(tx: Tx, schoolId: number, userId: number, batch: { id: number; classes: Record<string, ClassChoice>; cutover_on: string }, d: StudentData) {
  const choice = batch.classes[d.class_key];
  if (!choice || !("section_id" in choice)) throw new RowProblem(`Class “${d.class_key}” is not matched to a section.`);
  const [sec] = await tx<{ label: string; capacity: number; n: number }[]>`select c.name || ' ' || se.name as label, se.capacity, (select count(*) from students x where x.section_id = se.id and x.status = 'active')::int as n from sections se join classes c on c.id = se.class_id where se.id = ${choice.section_id} and c.school_id = ${schoolId}`;
  if (!sec) throw new RowProblem(`The section chosen for “${d.class_key}” no longer exists.`);
  if (sec.n >= sec.capacity) throw new RowProblem(`${sec.label} is full (${sec.n} of ${sec.capacity} places taken).`);
  const joined = d.joined_on ?? batch.cutover_on;
  await placementContext(tx, { actorId: userId, effectiveOn: joined, reason: `Imported from a file, batch ${batch.id}` });
  const [known] = await tx<{ id: number }[]>`select id from guardians where school_id = ${schoolId} and right(regexp_replace(phone, '\\D', '', 'g'), 10) = ${core.phoneKey(d.guardian_phone)} order by user_id is null, id limit 1`;
  const guardian = known?.id ?? (await tx<{ id: number }[]>`insert into guardians (school_id, name, relationship, phone, email, cnic, address) values (${schoolId}, ${d.guardian_name}, ${d.guardian_relationship}, ${d.guardian_phone}, ${d.guardian_email}, ${d.guardian_cnic}, ${d.address}) returning id`)[0].id;
  const [s] = await tx<{ id: number }[]>`insert into students (school_id, admission_no, roll_no, full_name, gender, date_of_birth, section_id, guardian_id, address, joined_on)
    values (${schoolId}, ${d.admission_no}, coalesce(${d.roll_no}::int, (select coalesce(max(roll_no), 0) + 1 from students where section_id = ${choice.section_id})), ${d.full_name}, ${d.gender}, ${d.date_of_birth}, ${choice.section_id}, ${guardian}, ${d.address}, ${joined}) returning id`;
  return s.id;
}

/**
 * The balance a family brought along is an ordinary invoice of its own kind, so it is collected, refunded and reported by the same
 * rules as every other. It is due on the cutover date, and late fees are not added to it: the old total already has them.
 */
async function openingBalance(tx: Tx, schoolId: number, batch: { id: number; cutover_on: string; file_name: string; approved_by: number }, r: ImportRow, studentId: number, amount: number) {
  const [i] = await tx<{ id: number }[]>`insert into invoices (school_id, student_id, invoice_no, period, kind, issued_on, due_on, amount, status, fine_applied_at)
    values (${schoolId}, ${studentId}, ${`OB-${batch.id}-${String(r.id)}`}, 'Opening balance', 'opening', ${batch.cutover_on}, ${batch.cutover_on}, ${amount}, 'unpaid', now()) returning id`;
  await tx`insert into invoice_lines (invoice_id, description, amount) values (${i.id}, ${`Balance brought forward before SchoolPay (${r.source_ref})`}, ${amount})`;
  await tx`insert into opening_balances (school_id, student_id, invoice_id, batch_id, row_id, source_ref, amount, cutover_on, approved_by) values (${schoolId}, ${studentId}, ${i.id}, ${batch.id}, ${r.id}, ${r.source_ref}, ${amount}, ${batch.cutover_on}, ${batch.approved_by})`;
  return i.id;
}

export const rowsOf = (schoolId: number, batchId: number, f: { state?: string; page: number; size: number }) => sql<(ImportRow & { count: number; admission_no: string | null; invoice_no: string | null })[]>`
  select r.id, r.sheet, r.row_no, r.kind, r.source_ref, r.raw, r.data, r.state, r.problems, r.notes, r.decision, r.match_id, r.student_id, r.invoice_id, s.admission_no, i.invoice_no, count(*) over ()::int as count
  from import_rows r left join students s on s.id = r.student_id left join invoices i on i.id = r.invoice_id
  where r.batch_id = ${batchId} and r.school_id = ${schoolId} and r.source_key <> '' ${f.state ? sql`and r.state = ${f.state}` : sql``} order by r.sheet, r.row_no limit ${f.size} offset ${(f.page - 1) * f.size}`;
