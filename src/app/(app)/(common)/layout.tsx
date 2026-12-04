import type { ReactNode } from "react";
import { Workspace } from "@/components/shell/workspace";
import { ROLES } from "@/lib/roles";

export default function Layout({ children }: { children: ReactNode }) {
  return <Workspace roles={[...ROLES]}>{children}</Workspace>;
}
