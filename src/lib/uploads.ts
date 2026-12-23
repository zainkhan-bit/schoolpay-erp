import "server-only";
import { createHash } from "node:crypto";
import { after } from "next/server";
import { asWorker, sql } from "./db";
import { databaseQueue, scanDue, scannerFromEnv } from "./scan-core";
import { UPLOAD_STATES, type UploadStatus } from "./upload-rules";

const quarantine = <T>(work: (tx: Parameters<Parameters<typeof sql.begin>[1]>[0]) => Promise<T>) => asWorker(() => sql.begin(work as never)) as Promise<T>;

/** Scans what is due if this server can reach a scanner. Otherwise scripts/scan-worker.ts does it next to the scanner. */
export async function scanUploads(opts: { limit?: number; only?: number } = {}) {
  const scanner = scannerFromEnv();
  return scanner ? scanDue(databaseQueue(quarantine, opts.only), scanner, opts) : null;
}
/** For a scanner outside that comes to the website for its files (src/app/api/scan). */
export const uploadQueue = databaseQueue(quarantine);
export const cleanUploads = () => asWorker(async () => (await sql<{ r: object }[]>`select clean_uploads() as r`)[0].r);

/** Scans right after the answer was sent, so the person who uploaded doesn't wait. A failure is tried again by the scheduled job. */
export function scanSoon() {
  if (scannerFromEnv()) after(() => scanUploads({ limit: 5 }).catch(() => {}));
}

/** Every download of an uploaded document goes through here. The row has already passed the school and record checks. */
export function fileResponse(f: { status: UploadStatus | null; data: Uint8Array | null } | undefined, headers: Record<string, string>) {
  if (!f) return new Response("Not found", { status: 404 });
  const status = f.status ?? "pending";
  if (status !== "clean" || !f.data) return new Response(status === "clean" ? "This file has been removed." : UPLOAD_STATES[status].explain, { status: status === "clean" ? 410 : status === "blocked" ? 403 : 423, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  return new Response(new Uint8Array(f.data), { headers: { ...headers, "x-content-type-options": "nosniff", "cache-control": "private, no-store" } });
}

/** Puts a file that has no record of its own yet (a spreadsheet) into quarantine and tries to scan it at once. */
export async function quarantineSpreadsheet(user: { id: number; schoolId: number }, file: { name: string; bytes: Uint8Array }, replacesBatch: number | null) {
  const id = await sql.begin(async (tx) => {
    const [u] = await tx<{ id: number }[]>`insert into uploads (school_id, kind, file_name, size, sha256, replaces_batch, created_by)
      values (${user.schoolId}, 'import', ${file.name.slice(0, 160)}, ${file.bytes.length}, ${createHash("sha256").update(file.bytes).digest("hex")}, ${replacesBatch}, ${user.id}) returning id`;
    await tx`insert into upload_files (upload_id, data) values (${u.id}, ${Buffer.from(file.bytes)})`;
    return u.id;
  });
  await scanUploads({ only: id, limit: 1 });
  const [{ status }] = await sql<{ status: UploadStatus }[]>`select status from uploads where id = ${id}`;
  return { id, status };
}

/** Hands a clean spreadsheet over once: whoever gets it, removes it from quarantine. */
export async function takeSpreadsheet(schoolId: number, id: number) {
  const [f] = await sql<{ file_name: string; replaces_batch: number | null; data: Buffer }[]>`select u.file_name, u.replaces_batch, d.data from uploads u join upload_files d on d.upload_id = u.id
    where u.id = ${id} and u.school_id = ${schoolId} and u.kind = 'import' and u.status = 'clean' and u.removed_at is null`;
  if (!f) return null;
  const [{ mine }] = await sql<{ mine: boolean }[]>`select remove_upload(${id}) as mine`;
  return mine ? { name: f.file_name, bytes: new Uint8Array(f.data), replaces: f.replaces_batch } : null;
}

export type UploadRow = { id: number; kind: "admission" | "support" | "payment_proof" | "import"; file_name: string; size: number; status: UploadStatus; attempts: number; next_try_at: string; finding: string; scanner: string; created_at: string; scanned_at: string | null; removed_at: string | null; sender: string | null; reviewer: string | null; count: number };
export const listUploads = (schoolId: number, f: { status?: UploadStatus; kind?: string; waiting?: boolean; page?: number; size?: number } = {}) => sql<UploadRow[]>`
  select p.id, p.kind, p.file_name, p.size, p.status, p.attempts, p.next_try_at::text, p.finding, p.scanner, p.created_at::text, p.scanned_at::text, p.removed_at::text, u.name as sender, r.name as reviewer, count(*) over ()::int as count
  from uploads p left join users u on u.id = p.created_by left join users r on r.id = p.reviewed_by
  where p.school_id = ${schoolId} ${f.status ? sql`and p.status = ${f.status}` : sql``} ${f.kind ? sql`and p.kind = ${f.kind}` : sql``} ${f.waiting ? sql`and p.removed_at is null` : sql``}
  order by p.created_at desc, p.id desc limit ${f.size ?? 50} offset ${((f.page ?? 1) - 1) * (f.size ?? 50)}`;
