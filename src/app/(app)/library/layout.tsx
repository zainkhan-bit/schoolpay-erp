import { requireSchoolUser } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import type { ReactNode } from "react";
import { Workspace } from "@/components/shell/workspace";

export default async function Layout({ children }: { children: ReactNode }) {
  await requirePermission(await requireSchoolUser(["librarian", "school_admin"]), "library.manage");
  return <Workspace roles={["librarian", "school_admin"]}>{children}</Workspace>;
}
