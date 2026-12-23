"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit, requireSchoolUser } from "../auth";
import { sql } from "../db";
import { scanSoon } from "../uploads";

const PAGE = "/admin/uploads";
/** Another round of tries for a file the scanner could not check. A blocked file stays blocked: the sender has to send a clean one. */
export async function scanAgain(id: number) {
  const user = await requireSchoolUser(["school_admin"]);
  const [u] = await sql<{ file_name: string }[]>`update uploads set status = 'pending', attempts = 0, next_try_at = now(), finding = '', reviewed_by = ${user.id}, reviewed_at = now()
    where id = ${id} and school_id = ${user.schoolId} and status = 'failed' and removed_at is null returning file_name`;
  if (!u) redirect(`${PAGE}?error=gone`);
  await audit(user, "upload.scan_again", "upload", id, { file: u.file_name });
  scanSoon();
  revalidatePath(PAGE);
  redirect(`${PAGE}?again=1`);
}

export async function removeUpload(id: number) {
  const user = await requireSchoolUser(["school_admin"]);
  const [u] = await sql<{ file_name: string; status: string }[]>`select file_name, status from uploads where id = ${id} and school_id = ${user.schoolId} and status in ('blocked','failed')`;
  const [{ done }] = u ? await sql<{ done: boolean }[]>`select remove_upload(${id}) as done` : [{ done: false }];
  if (!done) redirect(`${PAGE}?error=gone`);
  await audit(user, "upload.removed", "upload", id, { file: u.file_name, status: u.status }, "warning");
  revalidatePath(PAGE);
  redirect(`${PAGE}?removed=1`);
}
