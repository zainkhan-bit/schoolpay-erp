"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { hideEmailReminder } from "@/lib/actions/personal-email";
import { translate } from "@/lib/i18n";

/** On the home page only: without a verified personal email a forgotten password needs somebody's help. */
export function EmailReminder({ home, locale }: { home: string; locale: string }) {
  if (usePathname() !== home) return null;
  const t = (text: string) => translate(locale, text);
  return (
    <div role="status" className="no-print mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-12 bg-blue-soft px-4 py-3 text-[12px] font-bold text-[#1d4f91]">
      <span>{t("Verify a personal email, so you can reset your password yourself if you forget it.")} <Link href="/account#email" className="underline">{t("Verify now")}</Link></span>
      <form action={hideEmailReminder}><button className="underline">{t("Not now")}</button></form>
    </div>
  );
}
