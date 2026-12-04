import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { requireSchoolUser } from "@/lib/auth";
import { ImportForm } from "./import-form";

export const metadata: Metadata = { title: "Bulk student import · School Pay" };

export default async function ImportPage() {
  await requireSchoolUser(["school_admin"]);
  return (
    <>
      <PageHeader title="Bulk student import" subtitle="Validate a CSV, review problems, then import the valid rows" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <Card className="p-6"><ImportForm /></Card>
        <Card className="h-fit p-6">
          <CardHeader title="Format" subtitle="One student per line" />
          <ol className="mt-4 flex flex-col gap-2 text-[12px] text-ink">
            <li>1 · full_name</li><li>2 · gender (female / male)</li><li>3 · date_of_birth (YYYY-MM-DD)</li>
            <li>4 · class_section (e.g. 6A)</li><li>5 · guardian_name</li><li>6 · guardian_phone</li>
          </ol>
          <p className="mt-4 text-[11px] text-muted">Guardians with a matching phone number are linked as siblings.</p>
        </Card>
      </div>
    </>
  );
}
