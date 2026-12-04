import type { Metadata } from "next";
import { StatePage } from "@/components/shell/state-page";
import { Button, ButtonLink } from "@/components/ui/button";
import { getUser } from "@/lib/auth";
import { roleConfig } from "@/lib/roles";
import { logout } from "../(auth)/actions";

export const metadata: Metadata = { title: "Sign out · School Pay" };

export default async function SignOut() {
  const user = await getUser();
  return (
    <StatePage eyebrow="Confirm" title={user?.schoolName ? `Sign out of ${user.schoolName}?` : "Sign out of School Pay?"} body="Any unsaved changes may be lost. You can sign in again using your school account.">
      <form action={logout} className="flex flex-wrap gap-3">
        <Button type="submit">Sign out</Button>
        <ButtonLink href={user ? roleConfig[user.role].home : "/login"} variant="secondary">Stay signed in</ButtonLink>
      </form>
    </StatePage>
  );
}
