import { requireSchoolUser } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import type { ReactNode } from "react";
import { Workspace } from "@/components/shell/workspace";

export default async function Layout({ children }: { children: ReactNode }) {
  await requirePermission(await requireSchoolUser(["transport_manager", "school_admin"]), "transport.manage");
  return <Workspace roles={["transport_manager", "school_admin"]}>{children}</Workspace>;
}
