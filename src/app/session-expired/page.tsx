import type { Metadata } from "next";
import { StatePage } from "@/components/shell/state-page";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = { title: "Session ended · School Pay" };

export default function SessionExpired() {
  return (
    <StatePage eyebrow="Security" title="Your session has ended" body="For your security, sign in again. Unsaved changes may need to be re-entered.">
      <div className="flex flex-wrap gap-3"><ButtonLink href="/login?expired=1">Sign in again</ButtonLink><ButtonLink href="/" variant="secondary">Back to home</ButtonLink></div>
    </StatePage>
  );
}
