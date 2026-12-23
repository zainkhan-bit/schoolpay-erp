import type { Metadata } from "next";
import Link from "next/link";
import { Hero, Section } from "@/components/features/site";
import { ButtonLink } from "@/components/ui/button";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { asPublic, sql } from "@/lib/db";
import { submitApplication } from "./actions";
import { FileInput } from "@/components/ui/file-input";
import { MAX_DOCUMENT, MAX_TOGETHER } from "@/lib/upload-rules";

export const metadata: Metadata = { title: "Online admission · School Pay" };

const ERR: Record<string, string> = {
  school: "Choose a participating school.", student_name: "Enter the student’s full name.", gender: "Choose the student’s gender.",
  date_of_birth: "Enter a valid date of birth (age 3 to 20).", class_id: "Choose the grade you are applying for.",
  guardian_name: "Enter the guardian’s name.", guardian_relationship: "Enter the guardian’s relationship to the student.",
  guardian_contact: "Enter a phone number like +92 300 1234567 or a valid email.", consent: "Please confirm consent to process the application.",
  files: "Upload up to 3 PDF, JPG or PNG files, each under 2 MB and 4 MB together.", rate: "Several applications were already sent from this contact today. Please contact the school.",
};

export default async function ApplyPage({ searchParams }: PageProps<"/apply">) {
  const sp = await searchParams;
  const slug = typeof sp.school === "string" ? sp.school : "";
  const schools = await asPublic(() => sql<{ slug: string; name: string; city: string }[]>`select slug, name, city from schools where status in ('active','trial') order by name`);
  const school = schools.find((s) => s.slug === slug);
  const classes = school ? await asPublic(() => sql<{ id: number; name: string }[]>`select c.id, c.name from classes c join schools s on s.id = c.school_id where s.slug = ${slug} order by c.grade_level`) : [];
  const error = typeof sp.error === "string" ? sp.error : "";

  return (
    <>
      <Hero eyebrow="Online admission" title="Apply to a participating school" body="Select the school, then give the applicant’s and guardian’s details. The school’s admissions office reviews every application and contacts you." />
      <Section>
        <Link className="mb-4 inline-block font-bold text-brand underline" href="/apply/status">Check an existing application</Link>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div id="form" className="rounded-16 border border-line bg-paper p-6 shadow-card">
            {typeof sp.sent === "string" && (
              <div className="mb-4"><Notice>Application {sp.sent} received. Keep this reference; the school will contact you about the next steps.</Notice></div>
            )}
            {error && <div className="mb-4"><Notice tone="coral">{ERR[error] ?? "Please check the form."}</Notice></div>}
            <form method="get" action="/apply" className="flex flex-wrap items-end gap-3">
              <FormField label="School" name="school" className="min-w-[240px] flex-1">
                <Select id="school" name="school" defaultValue={slug} required>
                  <option value="">Select school</option>
                  {schools.map((s) => <option key={s.slug} value={s.slug}>{s.name} · {s.city}</option>)}
                </Select>
              </FormField>
              <button className="h-[44px] rounded-12 border border-line px-4 text-[12px] font-bold text-ink hover:bg-canvas">Continue</button>
            </form>
            {school ? (
              <form action={submitApplication} className="mt-6 grid gap-4 sm:grid-cols-2">
                <input type="hidden" name="school" value={school.slug} />
                <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
                <FormField label="Student name" name="student_name" error={error === "student_name" ? ERR.student_name : undefined}><Input id="student_name" name="student_name" required placeholder="Enter name" /></FormField>
                <FormField label="Gender" name="gender"><Select id="gender" name="gender" required defaultValue=""><option value="" disabled>Select</option><option value="female">Female</option><option value="male">Male</option></Select></FormField>
                <FormField label="Date of birth" name="date_of_birth"><Input id="date_of_birth" name="date_of_birth" type="date" required /></FormField>
                <FormField label="Applying for grade" name="class_id"><Select id="class_id" name="class_id" required defaultValue=""><option value="" disabled>Select grade</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></FormField>
                <FormField label="Previous school" name="previous_school" className="sm:col-span-2"><Input id="previous_school" name="previous_school" placeholder="Optional" /></FormField>
                <FormField label="Guardian name" name="guardian_name"><Input id="guardian_name" name="guardian_name" required placeholder="Enter name" /></FormField>
                <FormField label="Relationship" name="guardian_relationship"><Input id="guardian_relationship" name="guardian_relationship" required placeholder="Father, mother, guardian" /></FormField>
                <FormField label="Guardian contact" name="guardian_contact" className="sm:col-span-2"><Input id="guardian_contact" name="guardian_contact" required placeholder="Enter phone or email" /></FormField>
                <FormField label="Address" name="address" className="sm:col-span-2"><Textarea id="address" name="address" rows={2} /></FormField>
                <FormField label="Supporting documents" name="documents" hint="(birth certificate, last result · PDF/JPG/PNG, up to 3 files, 2 MB each, 4 MB together)" className="sm:col-span-2">
                  <FileInput id="documents" name="documents" maxFiles={3} maxEach={MAX_DOCUMENT} maxTogether={MAX_TOGETHER} accept="application/pdf,image/jpeg,image/png" className="py-2" />
                </FormField>
                <label className="flex items-center gap-2 text-[12px] text-ink sm:col-span-2"><input type="checkbox" name="needs_transport" /> The student will need school transport</label>
                <label className="flex items-start gap-2 text-[12px] text-ink sm:col-span-2"><input type="checkbox" name="consent" required className="mt-[2px]" /> I confirm permission for the school to process this application and the documents I upload, as described in the <Link href="/privacy" className="font-bold text-brand">privacy policy</Link>.</label>
                <div className="sm:col-span-2"><SubmitButton pendingText="Uploading and submitting…">Submit application</SubmitButton></div>
              </form>
            ) : (
              <p className="mt-6 text-[12px] text-muted">Select a school to see the grades it is admitting.</p>
            )}
          </div>
          <div className="space-y-4">
            <div className="rounded-16 border border-line bg-paper p-6 text-[13px] shadow-card">
              <h2 className="text-[16px] font-bold text-ink">Application instructions</h2>
              <ol className="mt-3 list-decimal space-y-2 pl-5 text-muted">
                <li>Select the school and the grade.</li>
                <li>Give the student’s and guardian’s details.</li>
                <li>Upload documents now or bring them to the interview.</li>
                <li>Confirm consent and submit. You get a reference number straight away.</li>
              </ol>
            </div>
            <div className="rounded-16 border border-line bg-paper p-6 text-[13px] shadow-card">
              <h2 className="text-[16px] font-bold text-ink">Already applied?</h2>
              <p className="mt-2 text-muted">The school’s office will call or email you. For questions, contact the school directly.</p>
              <div className="mt-3"><ButtonLink href="/faq" variant="secondary" size="sm">Read the FAQ</ButtonLink></div>
            </div>
          </div>
        </div>
      </Section>
    </>
  );
}
