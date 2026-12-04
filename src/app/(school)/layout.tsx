import type { ReactNode } from "react";
import { Sidebar } from "@/components/shell/sidebar";

export default function SchoolLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <Sidebar schoolName="Cedar School" />
      <main className="min-w-0 flex-1 px-4 py-[30px] md:px-8">
        <div className="mx-auto max-w-[1152px]">{children}</div>
      </main>
    </div>
  );
}
