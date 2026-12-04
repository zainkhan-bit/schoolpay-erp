import type { Metadata } from "next";
import { BookForm } from "@/components/features/book-form";
import { PageHeader } from "@/components/shell/page-header";
import { Notice } from "@/components/ui/form";
import { saveBook } from "@/lib/actions/library";
import { requireSchoolUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Add catalog item · School Pay" };

export default async function NewBook({ searchParams }: PageProps<"/library/catalog/new">) {
  await requireSchoolUser(["librarian", "school_admin"]);
  const sp = await searchParams;
  return (
    <>
      <PageHeader title="Add catalog item" subtitle="Create a verified catalog entry" />
      {sp.error && <div className="mb-4"><Notice tone="coral">Title, author, category and at least one copy are required.</Notice></div>}
      <div className="max-w-[760px]"><BookForm action={saveBook.bind(null, null)} /></div>
    </>
  );
}
