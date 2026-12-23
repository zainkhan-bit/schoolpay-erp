"use server";

import { heavyWork } from "@/lib/bounded";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "../auth";
import { sql, together } from "../db";
import { approveBatch, checkBatch, classesInFile, getBatch, importSome, mayApprove, OPEN, startBatch, type Batch, type BatchSheet, type ClassChoice } from "../import";
import { FIELDS, guessColumns, type SheetKind } from "../import-core";
import { requirePermission } from "../permissions";
import { rateLimit } from "../rate-limit";
import { MAX_FILE, SpreadsheetError } from "../spreadsheet";
import { quarantineSpreadsheet, takeSpreadsheet } from "../uploads";

const HOME = "/move-from-excel", page = (id: number, query = "") => `${HOME}/${id}${query}`;
/** The administrator prepares an import: it adds classes and students. */
const preparer = () => requireSchoolUser(["school_admin"]);
async function money() {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  await requirePermission(user, "fees.collect");
  return user;
}
async function openBatch(schoolId: number, id: number): Promise<Batch> {
  const b = await getBatch(schoolId, id);
  if (!b) redirect(HOME);
  if (!OPEN.includes(b.status)) redirect(page(id, "?error=closed"));
  return b;
}

export type UploadState = { error?: string } | undefined;
export async function uploadFile(replaceId: number | null, _: UploadState, form: FormData): Promise<UploadState> {
  const user = await preparer(), file = form.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose an .xlsx or .csv file." };
  if (file.size > MAX_FILE) return { error: "The file is larger than 4 MB. Remove pictures and unused sheets, then try again." };
  if (!(await rateLimit(`import:${user.schoolId}`, 30, 3600))) return { error: "Many files were uploaded in the last hour. Try again later." };
  if (replaceId) await openBatch(user.schoolId, replaceId);
  // Nothing opens the file before the malware scan has called it clean.
  const u = await quarantineSpreadsheet(user, { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }, replaceId);
  if (u.status === "blocked") return { error: "The malware scan blocked this file. Check your computer for malware, then upload a clean copy." };
  if (u.status !== "clean") redirect(`${HOME}?waiting=1`);
  return openUpload(u.id);
}

/** Goes on with a spreadsheet that has passed the scan. It is handed over once, so a second click finds nothing to do. */
export async function openUpload(uploadId: number): Promise<UploadState> {
  const user = await preparer(), file = await takeSpreadsheet(user.schoolId, uploadId);
  if (!file) redirect(HOME);
  const replace = file.replaces ? await openBatch(user.schoolId, file.replaces) : undefined;
  let id: number | null;
  try { id = await startBatch(user.schoolId, user.id, file, replace); } catch (e) {
    if (e instanceof SpreadsheetError) return { error: e.message };
    throw e;
  }
  if (!id) return { error: "This import has been approved, so its file can’t change." };
  await checkBatch(user.schoolId, (await getBatch(user.schoolId, id))!);
  await audit(user, replace ? "import.file_replaced" : "import.uploaded", "import_batch", id, { file: file.name.slice(0, 160), bytes: file.bytes.length });
  redirect(page(id));
}

export async function saveColumns(id: number, form: FormData) {
  const user = await preparer(), b = await openBatch(user.schoolId, id);
  const sheets: BatchSheet[] = b.sheets.map((s, i) => {
    const asked = String(form.get(`kind-${i}`)), kind = (asked in FIELDS ? asked : "ignore") as SheetKind | "ignore";
    if (kind === "ignore") return { ...s, kind, columns: {} };
    // Another kind of sheet has other columns, so they are guessed afresh and shown again.
    if (kind !== s.kind) return { ...s, kind, columns: guessColumns(kind, s.headers) };
    return { ...s, columns: Object.fromEntries(FIELDS[kind].map((f) => [f.key, String(form.get(`col-${i}-${f.key}`) ?? "")]).filter(([, h]) => s.headers.includes(h))) };
  });
  await sql`update import_batches set sheets = ${sql.json(sheets as never)} where id = ${id} and school_id = ${user.schoolId} and status in ('mapping','review')`;
  await checkBatch(user.schoolId, { ...b, sheets });
  const changed = sheets.some((s, i) => s.kind !== b.sheets[i].kind && s.kind !== "ignore");
  const missing = sheets.some((s) => s.kind !== "ignore" && FIELDS[s.kind].some((f) => f.required && !s.columns[f.key]));
  redirect(page(id, changed || missing ? "?step=columns" : "?step=classes"));
}

export async function saveClasses(id: number, form: FormData) {
  const user = await preparer(), b = await openBatch(user.schoolId, id), { classes, sections } = await classesInFile(user.schoolId, b);
  const next: Record<string, ClassChoice> = {};
  for (const [i, c] of classes.entries()) {
    const v = String(form.get(`section-${i}`) ?? "");
    if (sections.some((s) => String(s.id) === v)) next[c.key] = { section_id: Number(v) };
    else if (v === "new") {
      const d = z.object({ class: z.string().trim().min(1).max(40), grade: z.coerce.number().int().min(0).max(14), section: z.string().trim().regex(/^[A-Za-z0-9 ]{1,12}$/).transform((x) => x.toUpperCase()) })
        .safeParse({ class: form.get(`class-${i}`), grade: form.get(`grade-${i}`), section: form.get(`name-${i}`) });
      if (!d.success) redirect(page(id, `?step=classes&error=class&row=${i}`));
      const known = sections.find((s) => s.class_name.toLowerCase() === d.data.class.toLowerCase() && s.name.toUpperCase() === d.data.section);
      next[c.key] = known ? { section_id: known.id } : { create: d.data };
    }
  }
  await sql`update import_batches set classes = ${sql.json(next as never)}, status = 'review' where id = ${id} and school_id = ${user.schoolId} and status in ('mapping','review')`;
  await checkBatch(user.schoolId, { ...b, classes: next });
  redirect(page(id, "?step=rows"));
}

/** One line: add as new, use the student already here, leave out, or look at it again. */
export async function decideRow(id: number, rowId: number, back: string, form: FormData) {
  const user = await preparer(), b = await openBatch(user.schoolId, id), action = z.enum(["create", "match", "skip", "undo"]).safeParse(form.get("action"));
  if (action.success) {
    await sql`update import_rows set decision = ${action.data === "undo" ? null : sql.json({ action: action.data })} where id = ${rowId} and batch_id = ${id} and school_id = ${user.schoolId}`;
    await checkBatch(user.schoolId, b);
  }
  redirect(page(id, back.startsWith("?") ? back : "?step=rows"));
}
export async function skipProblems(id: number) {
  const user = await preparer(), b = await openBatch(user.schoolId, id);
  const r = await sql`update import_rows set decision = '{"action":"skip"}' where batch_id = ${id} and school_id = ${user.schoolId} and state = 'fix' and source_key <> ''`;
  await checkBatch(user.schoolId, b);
  await audit(user, "import.rows_left_out", "import_batch", id, { rows: r.count });
  redirect(page(id, "?step=rows"));
}
export async function cancelImport(id: number) {
  const user = await preparer();
  await together(async () => {
    const r = await sql`update import_batches set status = 'cancelled', finished_at = now() where id = ${id} and school_id = ${user.schoolId} and status in ('mapping','review','approved')`;
    // The families' details in a file that was never imported aren't needed any more.
    if (r.count) { await sql`delete from import_rows where batch_id = ${id} and school_id = ${user.schoolId}`; await audit(user, "import.cancelled", "import_batch", id, {}); }
  });
  redirect(HOME);
}

export async function approveImport(id: number, form: FormData) {
  const user = await money(), b = await openBatch(user.schoolId, id);
  if (!(await mayApprove(user))) redirect(page(id, "?step=cutover&error=approver"));
  const total = z.string().trim().transform((s) => Number(s.replace(/[, ]/g, ""))).pipe(z.number().min(0).max(1e11)).safeParse(form.get("source_total"));
  if (!total.success || !String(form.get("source_total")).trim()) redirect(page(id, "?step=cutover&error=total"));
  if (form.get("checked") !== "on") redirect(page(id, "?step=cutover&error=checked"));
  const r = await approveBatch(user.schoolId, user.id, b, { cutoverOn: String(form.get("cutover_on") ?? ""), sourceTotal: total.data, note: String(form.get("note") ?? "") });
  if (!r.ok) redirect(page(id, `?step=cutover&error=${encodeURIComponent(r.error)}`));
  await audit(user, "import.cutover_approved", "import_batch", id, { cutover_on: String(form.get("cutover_on")), source_total: total.data }, "warning");
  redirect(page(id));
}
/** Goes back to checking, as long as nothing has been imported. */
export async function reopenReview(id: number) {
  const user = await money();
  const r = await sql`update import_batches set status = 'review', approved_by = null, approved_at = null, approved_total = null, source_total = null where id = ${id} and school_id = ${user.schoolId} and status = 'approved'`;
  if (r.count) await audit(user, "import.approval_withdrawn", "import_batch", id, {}, "warning");
  redirect(page(id));
}

export type Progress = { ready: number; failed: number; imported: number; total: number; finished: boolean } | null;
/** Imports for a few seconds and says how far it got. The page calls it until nothing is left. */
export async function runImport(id: number): Promise<Progress> {
  const user = await money();
  const p = await heavyWork(() => importSome(user.schoolId, user.id, id));
  if (p?.finished) await audit(user, "import.finished", "import_batch", id, { imported: p.imported });
  if (!p || !p.ready) for (const path of ["/admin/students", "/accountant", page(id)]) revalidatePath(path);
  return p;
}
export async function retryFailed(id: number, form: FormData) {
  const user = await money(), one = Number(form.get("row")) || null, leave = form.get("action") === "leave";
  await sql`update import_rows set state = ${leave ? "skipped" : "ready"}, notes = ${leave ? sql.json([`Left out after the import failed, by ${user.name}.`]) : sql`notes`}, problems = ${leave ? sql`problems` : sql`'[]'`} where batch_id = ${id} and school_id = ${user.schoolId} and state = 'failed' and (${one}::bigint is null or id = ${one})
    and exists (select 1 from import_batches b where b.id = ${id} and b.status = 'importing')`;
  if (leave) await audit(user, "import.failed_row_left_out", "import_batch", id, { row: one }, "warning");
  const p = await importSome(user.schoolId, user.id, id, 1000);
  if (p?.finished) await audit(user, "import.finished", "import_batch", id, { imported: p.imported });
  redirect(page(id, leave ? "" : "?go=1"));
}
