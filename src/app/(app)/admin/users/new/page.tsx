import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { createUser } from "@/lib/actions/school";
import { requireSchoolUser } from "@/lib/auth";
import { UserForm } from "../user-form";

export const metadata: Metadata = { title: "Create user · School Pay" };

export default async function NewUserPage({ searchParams }: PageProps<"/admin/users/new">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  return (
    <>
      <PageHeader title="Create user" subtitle="Create an authorized school account" />
      <UserForm schoolId={user.schoolId} mode="create" action={createUser} error={typeof sp.error === "string" ? sp.error : undefined} min={typeof sp.min === "string" ? sp.min : undefined} />
    </>
  );
}
