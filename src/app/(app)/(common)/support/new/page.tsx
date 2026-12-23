import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { createTicket } from "@/lib/actions/support";
import { TICKET_CATEGORIES } from "@/lib/support-categories";
import { requireUser } from "@/lib/auth";
import { FileInput } from "@/components/ui/file-input";
import { MAX_DOCUMENT } from "@/lib/upload-rules";

export const metadata: Metadata = { title: "Create support ticket · School Pay" };
const ERR: Record<string, string> = { category: "Choose a category.", subject: "Enter a subject (5–120 characters).", body: "Describe the issue (at least 15 characters).", sensitive: "Remove passwords or CNIC numbers from the description before sending.", attachment: "Choose a PDF, PNG, or JPEG under 2 MB.", storage: "Your plan’s storage is full. Send the ticket without a file, or remove old uploads under Upload safety.", rate: "You’ve opened several tickets in the last hour. Please add to an existing one." };

export default async function NewTicketPage({ searchParams }: PageProps<"/support/new">) {
  const user = await requireUser();
  if (!user.schoolId) redirect("/support");
  const sp = await searchParams;
  const cat = typeof sp.category === "string" && sp.category in TICKET_CATEGORIES ? sp.category : "general";
  return (
    <>
      <PageHeader title="Create support ticket" subtitle="Submit a support request to the School Pay team" />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Please check the form."}</Notice></div>}
      <form action={createTicket}>
        <BuilderLayout
          summary={[["School", user.schoolName ?? "—"], ["Reply time", "Within 1 working day"], ["Urgent?", "Mark priority High"]]}
          steps={[{ label: "Category and subject", done: false }, { label: "Describe the issue", done: false }, { label: "Avoid passwords and sensitive student data", done: true }]}
          actions={<><SubmitButton>Submit ticket</SubmitButton><ButtonLink href="/support" variant="secondary">Cancel</ButtonLink></>}
        >
          <Card className="p-6">
            <CardHeader title="Your request" subtitle="Tell us what you were doing, what you expected and what happened" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Category" name="category"><Select id="category" name="category" defaultValue={cat}>{Object.entries(TICKET_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></FormField>
              <FormField label="Priority" name="priority"><Select id="priority" name="priority" defaultValue="normal"><option value="low">Low</option><option value="normal">Normal</option><option value="high">High (blocking work)</option></Select></FormField>
              <FormField label="Subject" name="subject" className="sm:col-span-2"><Input id="subject" name="subject" required placeholder="Enter subject" /></FormField>
              <FormField label="Description" name="body" className="sm:col-span-2"><Textarea id="body" name="body" rows={6} required placeholder="Describe the issue" /></FormField>
              <FormField label="Attachment" name="attachment" hint="(PDF, PNG, or JPEG under 2 MB)" className="sm:col-span-2"><FileInput id="attachment" name="attachment" maxEach={MAX_DOCUMENT} accept="application/pdf,image/jpeg,image/png" className="py-2" /></FormField>
            </div>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}
