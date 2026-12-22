import type { Metadata } from "next";
import { GoPage } from "@/components/features/online-checkout";

export const metadata: Metadata = { title: "Opening payment provider · School Pay" };

export default async function Page({ params, searchParams }: PageProps<"/student/fees/pay/[invoice]/go">) {
  return <GoPage invoice={(await params).invoice} sp={await searchParams} />;
}
