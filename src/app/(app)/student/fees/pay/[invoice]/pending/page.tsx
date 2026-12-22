import type { Metadata } from "next";
import { StatusPage } from "@/components/features/online-checkout";

export const metadata: Metadata = { title: "Payment status · School Pay" };

export default async function Page({ params, searchParams }: PageProps<"/student/fees/pay/[invoice]/pending">) {
  return <StatusPage invoice={(await params).invoice} sp={await searchParams} />;
}
