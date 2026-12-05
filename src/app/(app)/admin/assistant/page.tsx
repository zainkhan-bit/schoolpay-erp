import type { Metadata } from "next";
import { AssistantForm } from "@/components/features/assistant-form";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { AI_MODEL, AI_TASKS } from "@/lib/ai";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dateTime } from "@/lib/format";
import { getSetting } from "@/lib/settings";
import { clearHistory } from "./actions";
import { ConfirmButton } from "@/components/ui/confirm-button";

export const metadata: Metadata = { title: "AI assistant · School Pay" };

export default async function AssistantPage({ searchParams }: PageProps<"/admin/assistant">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const policy = await getSetting(user.schoolId, "ai");
  await sql`delete from ai_messages where school_id = ${user.schoolId} and created_at < now() - make_interval(days => ${policy.retentionDays})`;
  const messages = await sql<{ id: number; role: string; content: string; created_at: string }[]>`
    select id, role, content, created_at::text from ai_messages where user_id = ${user.id} order by id`;
  const allowed = policy.enabled && policy.allowedRoles.includes(user.role);
  const live = Boolean(process.env.ANTHROPIC_API_KEY);
  return (
    <>
      <PageHeader title="AI assistant" subtitle="Draft summaries and notices from your school's figures" actions={<ButtonLink href="/admin/assistant/settings" variant="secondary" size="sm">AI settings</ButtonLink>} />
      {!policy.enabled && <div className="mb-4"><Notice tone="amber">The AI assistant is turned off. An administrator can enable it in AI settings.</Notice></div>}
      {policy.enabled && !allowed && <div className="mb-4"><Notice tone="amber">Your role is not on the AI access list.</Notice></div>}
      {sp.cleared && <div className="mb-4"><Notice>Conversation history cleared.</Notice></div>}
      <BuilderLayout
        summary={[["Model", live ? AI_MODEL : "Template drafts"], ["Data", policy.allowFinanceData ? "Aggregated + finance" : "Aggregated only"], ["Retention", `${policy.retentionDays} days`]]}
        steps={[{ label: "Review generated output", done: messages.length > 0 }, { label: "No automatic changes", done: true }, { label: "Avoid sensitive data", done: true }, { label: "Clear history", done: messages.length === 0 }]}
        actions={<><form action={clearHistory}><ConfirmButton variant="secondary" size="md" disabled={!messages.length} title="Clear the assistant history?" body="Every question and answer in this history is deleted for good." confirmLabel="Clear history">Clear history</ConfirmButton></form><ButtonLink href="/admin/assistant/settings" variant="secondary">Policy</ButtonLink></>}
        preview={
          <Card className="p-6">
            <CardHeader title="Conversation" subtitle={messages.length ? `${messages.length / 2} draft${messages.length > 2 ? "s" : ""} · kept ${policy.retentionDays} days` : "No drafts yet"} />
            <ol className="mt-4 space-y-3">
              {messages.map((m) => (
                <li key={m.id} className={`rounded-12 p-4 text-[13px] ${m.role === "user" ? "bg-canvas" : "border border-line bg-paper"}`}>
                  <div className="mb-2 flex items-center justify-between gap-2"><Badge tone={m.role === "user" ? "blue" : "mint"}>{m.role === "user" ? "You" : "Assistant"}</Badge><span className="text-[11px] text-muted">{dateTime(m.created_at)}</span></div>
                  <p className="whitespace-pre-wrap text-ink" data-testid={m.role === "assistant" ? "ai-draft" : undefined}>{m.content}</p>
                </li>
              ))}
            </ol>
          </Card>
        }
      >
        <AssistantForm tasks={Object.entries(AI_TASKS)} hasHistory={messages.length > 0} disabled={!allowed} />
      </BuilderLayout>
    </>
  );
}
