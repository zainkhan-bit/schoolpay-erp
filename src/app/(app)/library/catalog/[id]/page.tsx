import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BookForm } from "@/components/features/book-form";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { saveBook } from "@/lib/actions/library";
import { requireSchoolUser } from "@/lib/auth";
import { date } from "@/lib/format";
import { getBook, listLoans } from "@/lib/queries/library";

export const metadata: Metadata = { title: "Catalog record · School Pay" };

export default async function BookPage({ params, searchParams }: PageProps<"/library/catalog/[id]">) {
  const user = await requireSchoolUser(["librarian", "school_admin"]);
  const sp = await searchParams;
  const b = await getBook(user.schoolId, Number((await params).id));
  if (!b) notFound();
  const loans = await listLoans(user.schoolId, { state: "all", bookId: b.id, limit: 30 });
  return (
    <>
      <PageHeader title={b.title} subtitle={`${b.author} · ${b.available} of ${b.copies} on shelf`} actions={<ButtonLink href={`/library/issue?book=${b.id}`} size="sm">Issue this book</ButtonLink>} />
      {sp.saved && <div className="mb-4"><Notice>Catalog record saved.</Notice></div>}
      {sp.error && <div className="mb-4"><Notice tone="coral">{sp.error === "copies" ? "Copies cannot be fewer than the number currently on loan." : "Check the required fields."}</Notice></div>}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <BookForm action={saveBook.bind(null, b.id)} book={b} />
        <Card className="p-5">
          <CardHeader title="Loan history" subtitle={`${loans.length} loans`} />
          <ul className="mt-3">
            {loans.map((l) => <li key={l.id} className="flex items-center justify-between gap-2 border-b border-line py-3 text-[12px] last:border-0"><span><b className="text-ink">{l.member}</b><br /><span className="text-muted">{date(l.issued_on)} → {l.returned_on ? date(l.returned_on) : `due ${date(l.due_on)}`}</span></span>{l.returned_on ? <Badge tone="gray">Returned</Badge> : l.days_late ? <Badge tone="coral">Overdue</Badge> : <Badge tone="blue">Issued</Badge>}</li>)}
          </ul>
        </Card>
      </div>
    </>
  );
}
