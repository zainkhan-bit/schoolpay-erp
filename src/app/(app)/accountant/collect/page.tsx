import { requirePermission } from "@/lib/permissions";
import type { Metadata } from "next";
import { FeeCollection } from "@/components/features/fee-collection";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { requireSchoolUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Receive payment · School Pay" };

export default async function AccountantCollectPage({ searchParams }: PageProps<"/accountant/collect">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  await requirePermission(user, "fees.collect");
  const sp = await searchParams;
  return (
    <>
      <PageHeader
        title="Receive payment"
        subtitle="Search a family account, review balances and issue a receipt"
        actions={
          <>
            <ButtonLink href="/accountant/invoices" variant="secondary" size="sm">Invoices</ButtonLink>
            <ButtonLink href="/accountant/fee-structure" variant="secondary" size="sm">Fee structure</ButtonLink>
            <ButtonLink href="/accountant/concessions" variant="secondary" size="sm">Concessions</ButtonLink>
            <ButtonLink href="/accountant" variant="secondary" size="sm">Finance dashboard</ButtonLink>
          </>
        }
      />
      <FeeCollection
        schoolId={user.schoolId}
        basePath="/accountant/collect"
        cashierName={user.name}
        q={typeof sp.q === "string" ? sp.q : undefined}
        guardianId={sp.family ? Number(sp.family) : undefined}
        studentId={sp.student ? Number(sp.student) : undefined}
      />
    </>
  );
}
