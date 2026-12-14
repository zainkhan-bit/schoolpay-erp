import { getUser } from "@/lib/auth";
import { sql } from "@/lib/db";

export async function GET(_: Request, { params }: { params: Promise<{ id: string; file: string }> }) {
  const user = await getUser();
  const { id, file } = await params;
  if (!user || !/^\d{1,9}$/.test(id) || !/^\d{1,15}$/.test(file)) return new Response("Not found", { status: 404 });
  const [attachment] = await sql<{ data: Uint8Array; name: string }[]>`
    select a.data, a.name from support_attachments a join support_tickets t on t.id = a.ticket_id
    where t.id = ${id} and a.id = ${file}
      and (${user.role === "super_admin"} or (${user.schoolId} = t.school_id and
        (t.user_id = ${user.id} or ${user.role === "school_admin"})))
  `;
  if (!attachment) return new Response("Not found", { status: 404 });
  const name = attachment.name.replace(/[^a-zA-Z0-9._ -]/g, "_");
  return new Response(new Uint8Array(attachment.data), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${name || "attachment"}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
