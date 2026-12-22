import { bounded } from "@/lib/bounded";
import { can } from "@/lib/permissions";
import { getUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { listBooks } from "@/lib/queries/library";

export const GET = bounded(async () => {
  const user = await getUser();
  if (!user?.schoolId || !["librarian", "school_admin"].includes(user.role)) return new Response("Forbidden", { status: 403 });
  if (!(await can(user, "library.manage"))) return new Response("Forbidden", { status: 403 });
  const books = await listBooks(user.schoolId);
  const csv = toCsv(["Title", "Author", "ISBN", "Category", "Shelf", "Copies", "Available", "Times borrowed"], books.map((b) => [b.title, b.author, b.isbn, b.category, b.shelf, b.copies, b.available, b.loans]));
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="library-inventory.csv"' } });
});
