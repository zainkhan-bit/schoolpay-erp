import type { Metadata } from "next";
import Link from "next/link";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { completeSetup, saveAcademicYear, saveCampus, saveSchoolProfile } from "@/lib/actions/school";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { date } from "@/lib/format";

export const metadata: Metadata = { title: "School setup · School Pay" };

const STEPS = [
  { key: "school", label: "School profile" },
  { key: "campus", label: "Campus setup" },
  { key: "year", label: "Academic year" },
  { key: "invite", label: "Invite staff" },
] as const;
type Step = (typeof STEPS)[number]["key"];

const ERR: Record<string, string> = {
  closed: "That year is already finished, so it can’t be made current again. Its dates were saved.",
  name: "Enter the school or campus name (at least 3 characters).", board: "Choose the education board.", timezone: "Choose a timezone.", logo: "Logo must be PNG, JPG, SVG or WebP under 300 KB.",
  code: "Campus code must be 2–12 letters, numbers or dashes.", code_taken: "Another campus already uses that code.", address: "Enter the campus address.", phone: "Enter a valid contact number.",
  limit: "Your plan’s campus limit is reached. Upgrade the subscription to add more campuses.", starts_on: "Choose the start date.", ends_on: "The end date must be after the start date.",
};

export default async function SetupPage({ searchParams }: PageProps<"/admin/setup">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const step: Step = (STEPS.find((s) => s.key === sp.step)?.key ?? "school") as Step;
  const [school] = await sql<{ name: string; timezone: string; board: string; locale: string; setup_completed_at: string | null }[]>`
    select name, timezone, board, locale, setup_completed_at::text from schools where id = ${user.schoolId}`;
  const [counts] = await sql<{ campuses: number; years: number; staff: number; invited: number }[]>`
    select (select count(*) from campuses where school_id = ${user.schoolId})::int as campuses,
      (select count(*) from academic_years where school_id = ${user.schoolId})::int as years,
      (select count(*) from users where school_id = ${user.schoolId} and role not in ('parent','student'))::int as staff,
      (select count(*) from users where school_id = ${user.schoolId} and status = 'invited')::int as invited`;
  const campuses = await sql<{ id: number; name: string; code: string; address: string }[]>`select id, name, code, address from campuses where school_id = ${user.schoolId} order by is_main desc, id`;
  const years = await sql<{ name: string; starts_on: string; ends_on: string; is_current: boolean; terms: string }[]>`select name, starts_on::text, ends_on::text, is_current, terms from academic_years where school_id = ${user.schoolId} order by starts_on desc`;
  const heads = await sql<{ id: number; name: string }[]>`select id, name from users where school_id = ${user.schoolId} and role in ('school_admin','coordinator') and status = 'active' order by name`;
  const done: Record<Step, boolean> = { school: Boolean(school.board), campus: counts.campuses > 0, year: counts.years > 0, invite: counts.staff > 1 };
  const error = typeof sp.error === "string" ? (ERR[sp.error] ?? "Please check the form.") : null;
  const nextYear = new Date().getFullYear();

  return (
    <>
      <PageHeader title="School setup wizard" subtitle="Complete your first-time school setup: profile, campus, academic year and staff." />
      <nav aria-label="Setup steps" className="mb-6 flex flex-wrap gap-2">
        {STEPS.map((s, i) => (
          <Link key={s.key} href={`/admin/setup?step=${s.key}`} aria-current={s.key === step ? "step" : undefined}
            className={`inline-flex h-9 items-center gap-2 rounded-full border px-4 text-[12px] font-bold ${s.key === step ? "border-brand bg-brand text-paper" : "border-line bg-paper text-ink hover:bg-canvas"}`}>
            <span>{done[s.key] ? "✓" : i + 1}</span>{s.label}
          </Link>
        ))}
      </nav>
      {error && <div className="mb-4"><Notice tone="coral">{error}</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Draft saved.</Notice></div>}
      {sp.added && <div className="mb-4"><Notice>Campus added. Add another or continue to the academic year.</Notice></div>}
      {school.setup_completed_at && <div className="mb-4"><Notice tone="blue">Setup was completed on {date(school.setup_completed_at)}. You can still change anything here.</Notice></div>}

      {step === "school" && (
        <form action={saveSchoolProfile} encType="multipart/form-data">
          <BuilderLayout
            summary={[["Campuses", counts.campuses], ["Academic years", counts.years], ["Staff accounts", counts.staff]]}
            steps={STEPS.map((s) => ({ label: s.label, done: done[s.key] }))}
            actions={<><SubmitButton name="next" value="campus">Continue to campus</SubmitButton><Button type="submit" name="next" value="stay" variant="secondary">Save draft</Button><ButtonLink href="/admin" variant="ghost">Cancel</ButtonLink></>}
          >
            <Card className="p-6">
              <CardHeader title="School profile" subtitle="Official details used on documents and the parent portal" />
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <FormField label="School name" name="name"><Input id="name" name="name" defaultValue={school.name} required placeholder="Official name" /></FormField>
                <FormField label="School timezone" name="timezone"><Select id="timezone" name="timezone" defaultValue={school.timezone}><option>Asia/Karachi</option><option>Asia/Dubai</option><option>Asia/Riyadh</option><option>Europe/London</option></Select></FormField>
                <FormField label="Education board" name="board"><Select id="board" name="board" defaultValue={school.board} required><option value="" disabled>Select board</option>{["BISE Lahore", "BISE Rawalpindi", "BISE Karachi", "FBISE Islamabad", "Cambridge (CAIE)", "Aga Khan Board"].map((b) => <option key={b}>{b}</option>)}</Select></FormField>
                <FormField label="Default language" name="locale"><Select id="locale" name="locale" defaultValue={school.locale}><option value="en">English</option><option value="ur">Urdu</option></Select></FormField>
                <FormField label="Logo" name="logo" hint="(PNG, JPG, SVG or WebP, under 300 KB)" className="sm:col-span-2"><Input id="logo" name="logo" type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" className="py-2" /></FormField>
              </div>
            </Card>
          </BuilderLayout>
        </form>
      )}

      {step === "campus" && (
        <form action={saveCampus}>
          <input type="hidden" name="from" value="setup" />
          <BuilderLayout
            summary={[["Campuses configured", counts.campuses], ...campuses.slice(0, 3).map((c) => [c.name, c.code || "—"] as [string, string])]}
            steps={STEPS.map((s) => ({ label: s.label, done: done[s.key] }))}
            actions={<><SubmitButton>Save campus</SubmitButton><Button type="submit" name="another" value="1" variant="secondary">Save and add another</Button><ButtonLink href="/admin/setup?step=year" variant="ghost">Skip to academic year</ButtonLink></>}
          >
            <Card className="p-6">
              <CardHeader title="Configure a campus" subtitle={counts.campuses ? "Add another campus, or skip if your campuses are already set up" : "Your first campus becomes the main campus"} />
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <FormField label="Campus name" name="name"><Input id="name" name="name" required placeholder="Main campus" /></FormField>
                <FormField label="Campus code" name="code"><Input id="code" name="code" required placeholder="CDR-MAIN" /></FormField>
                <FormField label="Address" name="address" className="sm:col-span-2"><Input id="address" name="address" required placeholder="Street and city" /></FormField>
                <FormField label="Contact number" name="phone"><Input id="phone" name="phone" placeholder="+92 42 1234 5678" /></FormField>
                <FormField label="Campus head" name="head_user_id"><Select id="head_user_id" name="head_user_id" defaultValue="0"><option value="0">Select administrator</option>{heads.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</Select></FormField>
              </div>
            </Card>
            {campuses.length > 0 && (
              <Card className="p-6">
                <CardHeader title="Existing campuses" action={<Link href="/admin/campuses" className="text-[11px] font-bold text-brand">Manage branches →</Link>} />
                <ul className="mt-3 divide-y divide-line text-[12px]">{campuses.map((c) => <li key={c.id} className="flex justify-between py-2"><span className="font-bold text-ink">{c.name}</span><span className="text-muted">{c.code} · {c.address}</span></li>)}</ul>
              </Card>
            )}
          </BuilderLayout>
        </form>
      )}

      {step === "year" && (
        <form action={saveAcademicYear}>
          <BuilderLayout
            summary={[["Academic years", counts.years], ["Current", years.find((y) => y.is_current)?.name ?? "Not set"]]}
            steps={STEPS.map((s) => ({ label: s.label, done: done[s.key] }))}
            actions={<><SubmitButton>Save academic year</SubmitButton><ButtonLink href="/admin/setup?step=invite" variant="secondary">Continue to staff invitations</ButtonLink></>}
          >
            <Card className="p-6">
              <CardHeader title="Define the school calendar" subtitle="Saving an existing year’s name updates its dates" />
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <FormField label="Academic year" name="name"><Input id="name" name="name" required defaultValue={`${nextYear}–${String(nextYear + 1).slice(2)}`} /></FormField>
                <FormField label="Terms" name="terms"><Select id="terms" name="terms" defaultValue="Three terms"><option>Two terms</option><option>Three terms</option><option>Four quarters</option></Select></FormField>
                <FormField label="Start date" name="starts_on"><Input id="starts_on" name="starts_on" type="date" required /></FormField>
                <FormField label="End date" name="ends_on"><Input id="ends_on" name="ends_on" type="date" required /></FormField>
                <label className="flex items-center gap-2 text-[12px] font-bold text-ink sm:col-span-2"><input type="checkbox" name="current" /> Make this the current academic year</label>
                <p className="text-[11px] text-muted sm:col-span-2">Making a new year current closes the running one and moves promoted students into their new classes. Leave it unticked to add next year ahead of time.</p>
              </div>
            </Card>
            <Card className="p-6">
              <CardHeader title="Review calendar" />
              <ul className="mt-3 divide-y divide-line text-[12px]">{years.map((y) => <li key={y.name} className="flex flex-wrap items-center justify-between gap-2 py-2"><span className="font-bold text-ink">{y.name}</span><span className="text-muted">{date(y.starts_on)} – {date(y.ends_on)} · {y.terms}</span>{y.is_current && <Badge>Current</Badge>}</li>)}</ul>
            </Card>
          </BuilderLayout>
        </form>
      )}

      {step === "invite" && (
        <BuilderLayout
          summary={[["Staff accounts", counts.staff], ["Pending invitations", counts.invited]]}
          steps={STEPS.map((s) => ({ label: s.label, done: done[s.key] }))}
          actions={<form action={completeSetup}><SubmitButton>Finish setup</SubmitButton></form>}
        >
          <Card className="p-6">
            <CardHeader title="Invite your staff" subtitle="Each person gets a secure link to set their own password" />
            <p className="mt-3 text-[12px] text-muted">Invite teachers, accountants, HR and other staff now, or later from Users & invitations. Their roles control what they can see.</p>
            <div className="mt-4 flex flex-wrap gap-2"><ButtonLink href="/admin/users/invite">Invite a staff member</ButtonLink><ButtonLink href="/admin/users/new" variant="secondary">Create an account</ButtonLink><ButtonLink href="/admin/students/import" variant="secondary">Import students</ButtonLink></div>
          </Card>
        </BuilderLayout>
      )}
    </>
  );
}
