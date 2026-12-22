import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { sql } from "./db";
import { examPolicy } from "./passing";
import { num, pkr } from "./format";
import type { AiPolicy } from "./settings";

export const AI_MODEL = "claude-opus-5-5";

export const AI_TASKS = {
  attendance: "Draft an attendance summary",
  fees: "Summarise fee collection",
  admissions: "Summarise admissions pipeline",
  exams: "Summarise exam results",
  notice: "Draft a parent notice",
} as const;
export type AiTask = keyof typeof AI_TASKS;

type Facts = { title: string; lines: string[] };

/** Aggregated, de-identified school figures. Never includes names, phone numbers or CNICs. */
export async function buildFacts(schoolId: number, task: AiTask, policy: AiPolicy): Promise<Facts> {
  const lines: string[] = [];
  const [school] = await sql<{ name: string }[]>`select name from schools where id = ${schoolId}`;
  lines.push(`School: ${school?.name ?? "School"}`);
  if (policy.dataAccess === "none") return { title: "No school data shared", lines: [...lines, "School data access is turned off in AI settings."] };
  if (task === "attendance" || task === "notice") {
    const [a] = await sql<{ day: string; present: number; absent: number; late: number; leave: number; total: number }[]>`
      select max(on_date)::text as day,
        count(*) filter (where status = 'present')::int as present, count(*) filter (where status = 'absent')::int as absent,
        count(*) filter (where status = 'late')::int as late, count(*) filter (where status = 'leave')::int as leave, count(*)::int as total
      from attendance where school_id = ${schoolId} and on_date = (select max(on_date) from attendance where school_id = ${schoolId})`;
    const [w] = await sql<{ rate: number }[]>`select round(100.0 * count(*) filter (where status in ('present','late')) / nullif(count(*),0), 1)::float as rate
      from attendance where school_id = ${schoolId} and on_date > (select max(on_date) - 7 from attendance where school_id = ${schoolId})`;
    const low = await sql<{ label: string; rate: number }[]>`
      select c.name || ' ' || s.name as label, round(100.0 * count(*) filter (where a.status in ('present','late')) / nullif(count(*),0), 1)::float as rate
      from attendance a join students st on st.id = a.student_id join sections s on s.id = st.section_id join classes c on c.id = s.class_id
      where a.school_id = ${schoolId} and a.on_date > (select max(on_date) - 7 from attendance where school_id = ${schoolId})
      group by c.name, s.name, c.grade_level order by rate asc limit 3`;
    if (a?.total) lines.push(`Latest day ${a.day}: ${a.present} present, ${a.late} late, ${a.absent} absent, ${a.leave} on leave of ${a.total} marked.`);
    if (w?.rate != null) lines.push(`7-day attendance rate: ${w.rate}%.`);
    if (low.length) lines.push(`Lowest sections this week: ${low.map((l) => `${l.label} ${l.rate}%`).join(", ")}.`);
  }
  if ((task === "fees" || task === "notice") && policy.allowFinanceData) {
    const [f] = await sql<{ billed: number; collected: number; outstanding: number; overdue: number; families: number }[]>`
      select coalesce(sum(amount - discount + fine),0)::float as billed, coalesce(sum(paid),0)::float as collected,
        coalesce(sum(amount - discount + fine - paid) filter (where status <> 'void'),0)::float as outstanding,
        count(*) filter (where status = 'overdue')::int as overdue,
        count(distinct student_id) filter (where status in ('unpaid','partial','overdue'))::int as families
      from invoices where school_id = ${schoolId} and status <> 'void'`;
    const [m] = await sql<{ month: number }[]>`select coalesce(sum(amount),0)::float as month from payments where school_id = ${schoolId} and status = 'completed' and received_at >= date_trunc('month', now())`;
    lines.push(`Fees billed ${pkr(f.billed)}, collected ${pkr(f.collected)} (${f.billed ? Math.round((100 * f.collected) / f.billed) : 0}%), outstanding ${pkr(f.outstanding)}.`);
    lines.push(`${f.overdue} overdue invoices; ${f.families} students with a balance. Collected this month: ${pkr(m.month)}.`);
  } else if (task === "fees") lines.push("Finance data is turned off in AI settings.");
  if (task === "admissions") {
    const rows = await sql<{ status: string; n: number }[]>`select status, count(*)::int as n from applications where school_id = ${schoolId} group by status order by status`;
    lines.push(`Applications by status: ${rows.map((r) => `${r.status.replace("_", " ")} ${r.n}`).join(", ") || "none"}.`);
    const [o] = await sql<{ online: number; month: number }[]>`select count(*) filter (where source = 'online')::int as online, count(*) filter (where submitted_at >= date_trunc('month', now()))::int as month from applications where school_id = ${schoolId}`;
    lines.push(`${o.online} applied online; ${o.month} submitted this month.`);
  }
  if (task === "exams") {
    const [e] = await sql<(Parameters<typeof examPolicy>[1] & { id: number; name: string })[]>`select id, name, status, academic_year_id as year_id, pass_percent, pass_source, pass_subject_rule from exams where school_id = ${schoolId} and status in ('published','marking') order by starts_on desc limit 1`;
    if (e) {
      const { percent: pass } = await examPolicy(schoolId, e);
      const [r] = await sql<{ avg: number; entered: number; fails: number }[]>`
        select round(avg(100.0 * m.marks / nullif(m.max_marks,0)),1)::float as avg, count(m.marks)::int as entered,
          count(*) filter (where 100.0 * m.marks / nullif(m.max_marks,0) < ${pass})::int as fails
        from exam_marks m where m.exam_id = ${e.id}`;
      const subj = await sql<{ name: string; avg: number }[]>`
        select sub.name, round(avg(100.0 * m.marks / nullif(m.max_marks,0)),1)::float as avg from exam_marks m
        join subjects sub on sub.id = m.subject_id
        where m.exam_id = ${e.id} and m.marks is not null group by sub.name order by avg desc`;
      lines.push(`${e.name} (${e.status}): ${num(r.entered)} marks entered, average ${r.avg ?? 0}%${pass === null ? "" : `, ${r.fails} below the ${pass}% passing percentage`}.`);
      if (subj.length) lines.push(`Strongest subject ${subj[0].name} ${subj[0].avg}%; weakest ${subj.at(-1)!.name} ${subj.at(-1)!.avg}%.`);
    } else lines.push("No exam is in marking or published.");
  }
  return { title: "Aggregated figures (no personal data)", lines };
}

const SYSTEM = `You are the School Pay ERP assistant for a school administrator in Pakistan.
Write clear, warm, professional drafts in plain English (or Urdu if asked). Use only the figures provided in <facts>; if something is missing, say so rather than guessing.
Never invent student names or personal details. Keep drafts under 200 words, with a short heading and 3–5 bullet points or short paragraphs.
You only draft text: you cannot change records, send messages or take actions in the system. End by reminding the reader to review before sharing.`;

export type AiResult = { text: string; source: "claude" | "template"; note?: string };

export async function generateDraft(task: AiTask, prompt: string, facts: Facts, history: { role: "user" | "assistant"; content: string }[]): Promise<AiResult> {
  if (!process.env.ANTHROPIC_API_KEY) return { text: templateDraft(task, prompt, facts), source: "template", note: "Set ANTHROPIC_API_KEY to generate drafts with Claude. Showing a template draft built from the same figures." };
  const client = new Anthropic();
  const user = `<task>${AI_TASKS[task]}</task>\n<facts>\n${facts.lines.join("\n")}\n</facts>\n${prompt ? `<request>${prompt}</request>` : ""}`;
  try {
    const res = await client.beta.messages.create({
      model: AI_MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      messages: [...history.slice(-6), { role: "user", content: user }],
    });
    if (res.stop_reason === "refusal") return { text: templateDraft(task, prompt, facts), source: "template", note: "Claude declined this request. Showing a template draft instead." };
    const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();
    return { text: text || templateDraft(task, prompt, facts), source: text ? "claude" : "template" };
  } catch (err) {
    const msg = err instanceof Anthropic.RateLimitError ? "Claude is busy right now (rate limit)." : err instanceof Anthropic.AuthenticationError ? "The Anthropic API key was rejected." : err instanceof Anthropic.APIError ? `Claude returned an error (${err.status ?? "network"}).` : "Claude could not be reached.";
    return { text: templateDraft(task, prompt, facts), source: "template", note: `${msg} Showing a template draft instead.` };
  }
}

function templateDraft(task: AiTask, prompt: string, facts: Facts) {
  const head: Record<AiTask, string> = {
    attendance: "Attendance summary", fees: "Fee collection summary", admissions: "Admissions update", exams: "Exam results overview", notice: "Notice to parents",
  };
  const body = facts.lines.slice(1).map((l) => `• ${l}`).join("\n");
  const close = task === "notice"
    ? "Dear parents,\n\nThank you for your continued support. Please ensure regular attendance and clear any outstanding fee before the due date. Contact the school office for any questions.\n\nRegards,\nSchool administration"
    : "Next steps: follow up with the sections and families highlighted above, and share this summary with the leadership team.";
  return `${head[task]}\n\n${body}\n\n${prompt ? `Requested focus: ${prompt}\n\n` : ""}${close}\n\nPlease review before sharing.`;
}
