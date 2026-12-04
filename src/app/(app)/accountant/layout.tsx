import type { ReactNode } from "react";
import { Workspace } from "@/components/shell/workspace";

export default function Layout({ children }: { children: ReactNode }) {
  return <Workspace roles={["accountant", "school_admin"]}>{children}</Workspace>;
}
