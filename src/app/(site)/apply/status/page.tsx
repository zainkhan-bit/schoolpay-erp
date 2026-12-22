import Link from "next/link";
import { cookies } from "next/headers";
import { Button } from "@/components/ui/button";
import { FormField, Input, Notice, Textarea } from "@/components/ui/form";
import { hashToken } from "@/lib/auth";
import { asPublic, sql, withSchool } from "@/lib/db";
import { requestApplicationAccess, submitApplicationCorrections, verifyApplicationAccess } from "./actions";
import { FileInput } from "@/components/ui/file-input";
import { MAX_DOCUMENT, MAX_TOGETHER } from "@/lib/upload-rules";

export default async function ApplicationStatus({ searchParams }: PageProps<"/apply/status">) {
  const sp = await searchParams;
  const token = (await cookies()).get("sp_application_access")?.value;
  const [found] = token ? await asPublic(() => sql<{ school: number | null }[]>`select application_school(${hashToken(token)}) as school`) : [];
  const [app] = token && found?.school ? await withSchool(found.school, () => sql<{ ref_no: string; status: string; decision_note: string }[]>`
    select a.ref_no, a.status, a.decision_note from application_access_tokens k
    join applications a on a.id = k.application_id join schools s on s.id = a.school_id
    where k.token_hash = ${hashToken(token)} and k.used_at is null and k.expires_at > now()
      and s.status in ('active','trial')`) : [];
  return <main className="mx-auto max-w-2xl space-y-5 px-4 py-12">
    <h1 className="text-2xl font-bold">Application status</h1>
    <Link className="text-brand underline" href="/apply">Back to admissions</Link>
    {sp.sent && <Notice>If the school, reference and email match, a sign-in code was requested. If you applied by phone, contact the school office.</Notice>}
    {sp.updated && <Notice>Your response was received and is back under review.</Notice>}
    {sp.error && <Notice tone="coral">{sp.error === "files" ? "Add a response or up to three PDF, JPG or PNG files under 2 MB each and 4 MB together." : sp.error === "closed" ? "This application is no longer accepting changes." : "That code is invalid or expired."}</Notice>}
    {app ? <>
      <p className="font-bold">{app.ref_no} · {app.status.replaceAll("_", " ")}</p>
      {app.decision_note && <p className="whitespace-pre-wrap">{app.decision_note}</p>}
      {app.status === "changes_requested" && <form action={submitApplicationCorrections} className="space-y-4">
        <FormField label="Response to the school" name="note"><Textarea id="note" name="note" maxLength={500} /></FormField>
        <FormField label="Replacement documents" name="documents"><FileInput id="documents" name="documents" accept="application/pdf,image/jpeg,image/png" maxFiles={3} maxEach={MAX_DOCUMENT} maxTogether={MAX_TOGETHER} /></FormField>
        <Button>Send corrections</Button>
      </form>}
    </> : <>
      <form action={requestApplicationAccess} className="space-y-3">
        <FormField label="School code" name="school"><Input id="school" name="school" required /></FormField>
        <FormField label="Application reference" name="ref"><Input id="ref" name="ref" required /></FormField>
        <FormField label="Guardian email" name="email"><Input id="email" name="email" type="email" required /></FormField>
        <Button>Email an access code</Button>
      </form>
      <form action={verifyApplicationAccess} className="space-y-3">
        <FormField label="Access code" name="code"><Input id="code" name="code" autoComplete="one-time-code" required /></FormField>
        <Button>View application</Button>
      </form>
    </>}
  </main>;
}
