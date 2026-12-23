import { getUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { fileResponse } from "@/lib/uploads";
import type { UploadStatus } from "@/lib/upload-rules";

export async function GET(_: Request, { params }: { params: Promise<{ id: string; file: string }> }) {
  const user = await getUser();
  const { id, file } = await params;
  if (!user || !/^\d{1,9}$/.test(id) || !/^\d{1,15}$/.test(file)) return new Response("Not found", { status: 404 });
  const [attachment] = await sql<{ data: Uint8Array | null; name: string; status: UploadStatus | null }[]>`
    select d.data, a.name, u.status from support_attachments a join support_tickets t on t.id = a.ticket_id left join uploads u on u.id = a.upload_id left join upload_files d on d.upload_id = u.id
    where t.id = ${id} and a.id = ${file}
      and (${user.role === "super_admin"} or (${user.schoolId} = t.school_id and
        (t.user_id = ${user.id} or ${user.role === "school_admin"})))
  `;
  const name = attachment?.name.replace(/[^a-zA-Z0-9._ -]/g, "_");
  return fileResponse(attachment, { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${name || "attachment"}"` });
}
