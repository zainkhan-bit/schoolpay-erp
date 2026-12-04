import type { ReactNode } from "react";
import { Workspace } from "@/components/shell/workspace";

export default function Layout({ children }: { children: ReactNode }) {
  return <Workspace roles={["hr_officer", "school_admin"]}>{children}</Workspace>;
}
