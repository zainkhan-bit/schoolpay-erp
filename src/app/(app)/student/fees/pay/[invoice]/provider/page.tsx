import type { Metadata } from "next";
import { DemoProviderPage } from "@/components/features/online-checkout";

export const metadata: Metadata = { title: "Payment provider · School Pay" };

export default async function Page({ params, searchParams }: PageProps<"/student/fees/pay/[invoice]/provider">) {
  return <DemoProviderPage invoice={(await params).invoice} sp={await searchParams} />;
}
