import type { Metadata } from "next";
import { CheckoutPage } from "@/components/features/online-checkout";

export const metadata: Metadata = { title: "Online payment checkout · School Pay" };

export default async function Page({ params, searchParams }: PageProps<"/student/fees/pay/[invoice]">) {
  return <CheckoutPage invoice={(await params).invoice} sp={await searchParams} />;
}
