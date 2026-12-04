import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { SubmitButton } from "@/components/ui/submit";
import { raiseComplaint } from "@/lib/actions/support";
import { COMPLAINT_CATEGORIES } from "@/lib/support-categories";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago } from "@/lib/format";

export const metadata: Metadata = { title: "Complaints · School Pay" };
const ERR: Record<string, string> = { category: "Choose a category.", subject: "Enter a short subject (5–120 characters).", body: "Describe the complaint (at least 15 characters)." };

export default async function MyComplaints({ searchParams }: PageProps<"/complaints">) {
  const user = await requireUser();
  if (!user.schoolId) redirect("/support");
  if (user.role === "school_admin") redirect("/admin/complaints");
  if (user.role === "coordinator") redirect("/coordinator/complaints");
  const sp = await searchParams;
  const rows = await sql<{ id: number; category: string; subject: string; status: string; resolution: string; created_at: string }[]>`
    select id, category, subject, status, resolution, created_at::text from complaints where raised_by = ${user.id} order by created_at desc`;
  return (
    <>
      <PageHeader title="Complaints" subtitle="Raise a concern with the school office. Only the administrator and assigned coordinators see it." />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Please check the form."}</Notice></div>}
      {sp.raised && <div className="mb-4"><Notice>Complaint CMP-{String(sp.raised).padStart(3, "0")} sent. You’ll be notified when it is reviewed.</Notice></div>}
      <div className="grid gap-6 xl:grid-cols-[400px_minmax(0,1fr)]">
        <Card className="h-fit p-6">
          <CardHeader title="Raise a complaint" />
          <form action={raiseComplaint} className="mt-4 space-y-4">
            <FormField label="Category" name="category"><Select id="category" name="category" defaultValue="Other">{COMPLAINT_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select></FormField>
            <FormField label="Subject" name="subject"><Input id="subject" name="subject" required /></FormField>
            <FormField label="Details" name="body"><Textarea id="body" name="body" rows={5} required /></FormField>
            <SubmitButton>Send complaint</SubmitButton>
          </form>
        </Card>
        <Card className="p-6">
          <CardHeader title="My complaints" />
          <div className="mt-4"><DataTable rows={rows} rowKey={(r) => r.id} empty="You haven’t raised any complaints." columns={[
            { key: "r", header: "Ref", cell: (r) => `CMP-${String(r.id).padStart(3, "0")}` },
            { key: "s", header: "Subject", cell: (r) => <span><span className="font-bold">{r.subject}</span><br /><span className="text-[11px] text-muted">{r.category} · {ago(r.created_at)}</span>{r.resolution && <><br /><span className="text-[11px] text-brand">{r.resolution}</span></>}</span> },
            { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
          ]} /></div>
        </Card>
      </div>
    </>
  );
}
