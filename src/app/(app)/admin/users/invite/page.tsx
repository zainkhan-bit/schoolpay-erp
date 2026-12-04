import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { inviteUser } from "@/lib/actions/school";
import { requireSchoolUser } from "@/lib/auth";
import { UserForm } from "../user-form";

export const metadata: Metadata = { title: "Invite user · School Pay" };

export default async function InvitePage({ searchParams }: PageProps<"/admin/users/invite">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  return (
    <>
      <PageHeader title="Invite user" subtitle="Send a secure invitation to a staff member" />
      <UserForm schoolId={user.schoolId} mode="invite" action={inviteUser} error={typeof sp.error === "string" ? sp.error : undefined} />
    </>
  );
}
