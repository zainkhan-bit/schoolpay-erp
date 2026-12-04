"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { AI_TASKS, buildFacts, generateDraft, type AiTask } from "@/lib/ai";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getSetting, saveSetting } from "@/lib/settings";

export type AskState = { error?: string; note?: string } | undefined;

export async function askAssistant(_: AskState, form: FormData): Promise<AskState> {
  const user = await requireSchoolUser(["school_admin"]);
  const policy = await getSetting(user.schoolId, "ai");
  if (!policy.enabled) return { error: "The AI assistant is turned off for this school." };
  if (!policy.allowedRoles.includes(user.role)) return { error: "Your role is not allowed to use the AI assistant." };
  const d = z.object({ task: z.enum(Object.keys(AI_TASKS) as [AiTask, ...AiTask[]]), prompt: z.string().trim().max(600), conversation: z.enum(["new", "continue"]) }).safeParse(Object.fromEntries(form));
  if (!d.success) return { error: "Choose a task and keep the request under 600 characters." };
  if (/\b\d{5}-\d{7}-\d\b|\b03\d{2}[- ]?\d{7}\b/.test(d.data.prompt)) return { error: "Remove CNIC or phone numbers from your request. The assistant only works with aggregated data." };
  if (d.data.conversation === "new") await sql`delete from ai_messages where user_id = ${user.id}`;
  const history = d.data.conversation === "continue"
    ? await sql<{ role: "user" | "assistant"; content: string }[]>`select role, content from ai_messages where user_id = ${user.id} order by id`
    : [];
  const facts = await buildFacts(user.schoolId, d.data.task, policy);
  const result = await generateDraft(d.data.task, d.data.prompt, facts, [...history]);
  const asked = `${AI_TASKS[d.data.task]}${d.data.prompt ? ` — ${d.data.prompt}` : ""}`;
  await sql`insert into ai_messages (school_id, user_id, role, content) values (${user.schoolId}, ${user.id}, 'user', ${asked}), (${user.schoolId}, ${user.id}, 'assistant', ${result.text})`;
  await audit(user, "ai.draft_generated", "ai", d.data.task, { source: result.source });
  revalidatePath("/admin/assistant");
  return { note: result.note };
}

export async function clearHistory() {
  const user = await requireSchoolUser(["school_admin"]);
  await sql`delete from ai_messages where user_id = ${user.id}`;
  await audit(user, "ai.history_cleared", "ai", user.id);
  redirect("/admin/assistant?cleared=1");
}

export async function saveAiPolicy(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const access = String(form.get("access"));
  const data = String(form.get("data"));
  const retention = Number(form.get("retention"));
  if (![7, 30, 90].includes(retention) || !["admins", "admins_finance", "all_staff"].includes(access) || !["aggregated", "aggregated_finance", "none"].includes(data)) redirect("/admin/assistant/settings?error=1");
  const allowedRoles = access === "admins" ? ["school_admin"] : access === "admins_finance" ? ["school_admin", "accountant"] : ["school_admin", "accountant", "teacher", "hr_officer", "librarian", "transport_manager"];
  const policy = {
    enabled: form.get("enabled") === "on",
    allowedRoles,
    allowStudentData: false,
    allowFinanceData: data !== "none",
    aggregatedOnly: true,
    retentionDays: retention,
    approvalRequired: form.get("approval") === "required",
    dataAccess: data,
  };
  await saveSetting(user.schoolId, "ai", policy);
  await sql`delete from ai_messages where school_id = ${user.schoolId} and created_at < now() - make_interval(days => ${retention})`;
  await audit(user, policy.enabled ? "ai.policy_saved" : "ai.disabled", "school_settings", "ai", policy, policy.enabled ? "info" : "warning");
  revalidatePath("/admin/assistant");
  redirect("/admin/assistant/settings?saved=1");
}
