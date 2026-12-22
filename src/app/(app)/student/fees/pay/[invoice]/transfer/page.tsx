import type { Metadata } from "next";
import { TransferPage } from "@/components/features/online-checkout";

export const metadata: Metadata = { title: "Send a transfer · School Pay" };

export default async function Page({ params, searchParams }: PageProps<"/student/fees/pay/[invoice]/transfer">) {
  return <TransferPage invoice={(await params).invoice} sp={await searchParams} />;
}
