import type { Metadata } from "next";
import { FamilyFees } from "@/components/features/family-fees";

export const metadata: Metadata = { title: "Fees & receipts · School Pay" };

export default async function StudentFees({ searchParams }: PageProps<"/student/fees">) {
  return <FamilyFees sp={await searchParams} />;
}
