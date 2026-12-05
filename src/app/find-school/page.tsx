import type { Metadata } from "next";
import { StatePage } from "@/components/shell/state-page";
import { ButtonLink } from "@/components/ui/button";
import { FormField, Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { findSchool } from "./actions";

export const metadata: Metadata = { title: "Find your school · School Pay" };

export default async function FindSchool({ searchParams }: PageProps<"/find-school">) {
  const sp = await searchParams;
  return (
    <StatePage eyebrow="School" title="Find your school" body="Enter the school code from your welcome letter or invitation, for example cedar-grammar.">
      {sp.error && <div className="mb-4"><Notice tone="coral">{sp.error === "notfound" ? "No active school uses that code. Check the code or ask the school office." : sp.error === "rate" ? "Too many searches. Wait a few minutes and try again." : "Enter your school code."}</Notice></div>}
      <form action={findSchool} className="space-y-4">
        <FormField label="School code" name="code"><Input id="code" name="code" required defaultValue={typeof sp.code === "string" ? sp.code : ""} placeholder="Enter your school code" autoComplete="organization" /></FormField>
        <div className="flex flex-wrap gap-3"><SubmitButton pendingText="Looking up…">Continue to login</SubmitButton><ButtonLink href="/" variant="secondary">Back to home</ButtonLink></div>
      </form>
    </StatePage>
  );
}
