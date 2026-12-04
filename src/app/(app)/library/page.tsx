import type { Metadata } from "next";
import { LibraryOverview } from "@/components/features/library-overview";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { requireSchoolUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Library · School Pay" };

export default async function LibraryDashboard({ searchParams }: PageProps<"/library">) {
  const user = await requireSchoolUser(["librarian", "school_admin"]);
  const sp = await searchParams;
  return (
    <>
      <PageHeader title="Library" subtitle="Catalogue, lending and overdue follow-up" actions={<><ButtonLink href="/library/issue" size="sm">Issue a book</ButtonLink><ButtonLink href="/library/catalog" variant="secondary" size="sm">Catalog</ButtonLink></>} />
      <LibraryOverview schoolId={user.schoolId} base="/library" reminded={typeof sp.reminded === "string" ? sp.reminded : undefined} />
    </>
  );
}
