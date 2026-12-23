import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ImportRunner, UploadForm } from "@/components/features/import-client";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, type Tone } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Input, Label, Notice, Select } from "@/components/ui/form";
import { Pager } from "@/components/ui/pager";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { DataTable } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import { approveImport, cancelImport, decideRow, reopenReview, retryFailed, saveClasses, saveColumns, skipProblems } from "@/lib/actions/import";
import { requireSchoolUser } from "@/lib/auth";
import { date, dateTime, pkrExact as pkr } from "@/lib/format";
import { batchTotals, classesInFile, getBatch, mayApprove, OPEN, rowsOf, type ImportRow } from "@/lib/import";
import { FIELDS, type RowState } from "@/lib/import-core";
import { can } from "@/lib/permissions";
import { pageParam, schoolClock } from "@/lib/school-filters";

export const metadata: Metadata = { title: "Move from Excel · School Pay" };
const SIZE = 50;
const STATE: Record<RowState, { label: string; tone: Tone }> = { ready: { label: "Ready", tone: "mint" }, fix: { label: "Needs correction", tone: "coral" }, decide: { label: "Needs a decision", tone: "amber" }, skipped: { label: "Left out", tone: "gray" }, imported: { label: "Imported", tone: "mint" }, failed: { label: "Failed", tone: "coral" } };
const STEPS = [["columns", "1. Columns"], ["classes", "2. Classes"], ["rows", "3. Lines"], ["cutover", "4. Cutover"]] as const;
const ERR: Record<string, string> = {
  closed: "This import has been approved, so it can’t change any more.", class: "Give the new class a name, a grade number from 0 to 14, and a section.", approver: "An accountant has to approve the cutover.", checked: "Confirm that you compared the total with the school’s own books.",
  open_rows: "Some lines still need a correction or a decision.", date: "Choose a cutover date in the current academic year, not in the future.", closed_month: "The month of that cutover date is already closed. Choose a later date, or ask the administrator to reopen the month.", year: "Set the current academic year first.", total: "That total does not agree with the file. Find the difference before you go on.",
  note: "Say in the note why balances are left out, in at least 10 characters.", nothing: "No line is ready to import.", status: "Someone else already approved or cancelled this import.",
};
const KIND = { students: "Students", fees: "Fee structure", balances: "Opening balances", ignore: "Don’t import this sheet" };

export default async function ImportBatch({ params, searchParams }: PageProps<"/move-from-excel/[id]">) {
  const user = await requireSchoolUser(["school_admin", "accountant"]);
  const b = await getBatch(user.schoolId, Number((await params).id));
  if (!b) notFound();
  const sp = await searchParams, admin = user.role === "school_admin", open = OPEN.includes(b.status), page = pageParam(sp), path = `/move-from-excel/${b.id}`;
  const [t, { today }] = await Promise.all([batchTotals(user.schoolId, b.id), schoolClock(user.schoolId)]);
  const missing = b.sheets.some((s) => s.kind !== "ignore" && FIELDS[s.kind].some((f) => f.required && !s.columns[f.key])) || b.sheets.every((s) => s.kind === "ignore");
  const asked = STEPS.find(([k]) => k === sp.step)?.[0], step = asked ?? (missing ? "columns" : b.status === "mapping" ? (admin ? "columns" : "rows") : t.fix || t.decide ? "rows" : "cutover");
  const state = (Object.keys(STATE) as RowState[]).find((k) => k === sp.state) ?? (open && t.fix && !sp.state ? "fix" : open && t.decide && !sp.state ? "decide" : undefined);
  const error = typeof sp.error === "string" ? sp.error : "";
  return (
    <>
      <PageHeader title={b.file_name} subtitle={`Batch ${b.id} · uploaded by ${b.creator ?? "a former user"} · ${dateTime(b.created_at)}`} actions={<><ButtonLink href="/move-from-excel" size="sm" variant="secondary">All imports</ButtonLink>{b.status !== "cancelled" && <ButtonLink href={`${path}/report?show=all`} prefetch={false} size="sm" variant="secondary">Download all lines</ButtonLink>}</>} />
      {error && <div className="mb-4"><Notice tone="coral">{error.startsWith("limit:") ? error.slice(6) : ERR[error] ?? "Something went wrong. Try again."}</Notice></div>}
      {b.status === "cancelled" ? <Notice tone="amber">This import was cancelled. Nothing was added to SchoolPay, and the file’s lines were deleted.</Notice> : (
        <div className="space-y-6">
          <StatGrid>
            <StatCard label={open ? "Ready" : "Imported"} value={open ? t.ready : t.imported} note={`${t.students} student lines${t.fees_file ? `, ${t.fees_file} fees` : ""}`} />
            <StatCard label={open ? "Need correction" : "Failed"} value={open ? t.fix : t.failed} note={open ? "Fix, or leave out" : "Try again, or leave out"} tone={(open ? t.fix : t.failed) ? "coral" : "brand"} />
            <StatCard label={open ? "Need a decision" : "Left out"} value={open ? t.decide : t.skipped} note={open ? "Already in SchoolPay?" : "Not added to SchoolPay"} tone="amber" />
            <StatCard label="Opening balances" value={pkr(t.to_import)} note={`${t.arrears} famil${t.arrears === 1 ? "y owes" : "ies owe"} money. File total ${pkr(t.file_total)}`} tone="blue" />
          </StatGrid>
          {open && <Tabs current={step} items={STEPS.map(([value, label]) => ({ value, label, href: `${path}?step=${value}`, count: value === "rows" ? t.fix + t.decide : undefined }))} />}
          {open && step === "columns" && <Columns />}
          {open && step === "classes" && <Classes />}
          {open && step === "cutover" && <Cutover />}
          {!open && <Result />}
          {(!open || step === "rows") && <Rows />}
          {admin && (open || b.status === "approved") && <form action={cancelImport.bind(null, b.id)}><ConfirmButton title="Cancel this import?" body="Nothing has been added to SchoolPay yet. The lines of the file are deleted." confirmLabel="Cancel the import">Cancel this import</ConfirmButton></form>}
        </div>
      )}
    </>
  );

  function Columns() {
    return (
      <Card className="p-6">
        <CardHeader title="Which column is which?" subtitle="We matched the headings we recognised. Dates are read day first, so 03/04/2015 is 3 April 2015." />
        <form action={saveColumns.bind(null, b!.id)} className="mt-4 space-y-8">
          <fieldset disabled={!admin} className="space-y-8">
            {b!.sheets.map((s, i) => (
              <section key={i} aria-label={s.name}>
                <div className="mb-3 flex flex-wrap items-end gap-3"><div><Label htmlFor={`kind-${i}`}>{s.name === "CSV" ? "The file" : `Sheet “${s.name}”`}, {s.rows} lines</Label><Select id={`kind-${i}`} name={`kind-${i}`} defaultValue={s.kind} className="w-[240px]">{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></div></div>
                {s.kind !== "ignore" && <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                  {FIELDS[s.kind].map((f) => (
                    <div key={f.key}><Label htmlFor={`col-${i}-${f.key}`}>{f.label}{f.required ? " (required)" : ""}</Label>
                      <Select id={`col-${i}-${f.key}`} name={`col-${i}-${f.key}`} defaultValue={s.columns[f.key] ?? ""} aria-invalid={f.required && !s.columns[f.key] ? true : undefined}><option value="">{f.required ? "Choose a column" : "Not in the file"}</option>{s.headers.map((h) => <option key={h} value={h}>{h}</option>)}</Select>
                      {f.help && <p className="mt-1 text-[11px] text-muted">{f.help}</p>}</div>
                  ))}
                </div>}
              </section>
            ))}
            {admin && <SubmitButton pendingText="Checking every line…">Save and continue</SubmitButton>}
          </fieldset>
        </form>
        {admin && <div className="mt-8 border-t border-line pt-6"><CardHeader title="Use a corrected file instead" subtitle="It replaces the lines of this import. Your column and class choices stay." /><div className="mt-3"><UploadForm replace={b!.id} label="Replace the file" /></div></div>}
      </Card>
    );
  }

  async function Classes() {
    const { classes, sections } = await classesInFile(user.schoolId, b!);
    return (
      <Card className="p-6">
        <CardHeader title="Classes and sections" subtitle="Each way your file writes a class, and the section those students go to" />
        <form action={saveClasses.bind(null, b!.id)} className="mt-4"><fieldset disabled={!admin}>
          <ul className="divide-y divide-line">
            {classes.length === 0 && <li className="py-4 text-[13px] text-muted">This file has no student lines.</li>}
            {classes.map((c, i) => {
              const made = c.choice && "create" in c.choice ? c.choice.create : null, value = !c.choice ? "" : "section_id" in c.choice ? String(c.choice.section_id) : "new";
              return (
                <li key={c.key} className="grid items-end gap-3 py-3 text-[13px] md:grid-cols-[180px_240px_minmax(0,1fr)]">
                  <div><p className="font-bold text-ink">{c.key}</p><p className="text-[11px] text-muted">{c.students} student{c.students === 1 ? "" : "s"}{c.automatic ? " · matched by name" : ""}</p></div>
                  <Select name={`section-${i}`} aria-label={`Section for ${c.key}`} defaultValue={value}><option value="">Not matched yet</option>{sections.map((s) => <option key={s.id} value={s.id}>{s.class_name} {s.name}</option>)}<option value="new">Create a new class or section</option></Select>
                  <div className="flex flex-wrap gap-2"><Input name={`class-${i}`} aria-label={`New class name for ${c.key}`} defaultValue={made?.class ?? c.guess.name} className="w-[150px]" /><Input name={`grade-${i}`} aria-label={`Grade number for ${c.key}`} type="number" min={0} max={14} defaultValue={made?.grade ?? c.guess.grade ?? ""} className="w-[80px]" /><Input name={`name-${i}`} aria-label={`New section for ${c.key}`} defaultValue={made?.section ?? (c.guess.section || "A")} className="w-[90px]" /></div>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-[12px] text-muted">The class name, grade number and section on the right are only used when you choose to create one. Nursery and KG have grade number 0. New sections are created when the import starts.</p>
          {admin && <div className="mt-4"><SubmitButton pendingText="Checking every line…">Save and check the lines</SubmitButton></div>}
        </fieldset></form>
      </Card>
    );
  }

  async function Rows() {
    const rows = await rowsOf(user.schoolId, b!.id, { state, page, size: SIZE }), total = rows[0]?.count ?? 0;
    const back = `?step=rows${sp.state ? `&state=${sp.state}` : ""}${page > 1 ? `&page=${page}` : ""}`;
    const tabs = (Object.keys(STATE) as RowState[]).filter((k) => t[k] > 0 || k === state);
    const amount = (r: ImportRow) => (r.kind === "fees" ? r.data.amount : r.data.opening_balance);
    return (
      <Card className="p-6">
        <CardHeader title="Lines" subtitle="Every line of the file, with its place in it" action={(t.fix > 0 || t.decide > 0 || t.failed > 0) && <ButtonLink href={`${path}/report`} prefetch={false} size="sm" variant="secondary">Download the lines to correct</ButtonLink>} />
        <div className="mt-4"><Tabs current={state ?? "all"} items={[{ value: "all", label: "All", href: `${path}?step=rows&state=all`, count: t.rows }, ...tabs.map((k) => ({ value: k, label: STATE[k].label, href: `${path}?step=rows&state=${k}`, count: t[k] }))]} /></div>
        {open && admin && t.fix > 0 && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-12 bg-canvas px-4 py-3 text-[12px]"><span>Correct these in your file and replace it under Columns, or leave them out and import them later as a file of their own.</span><form action={skipProblems.bind(null, b!.id)}><SubmitButton size="sm" variant="secondary" pendingText="Working…">Leave out all {t.fix}</SubmitButton></form></div>}
        <div className="mt-3"><DataTable caption="Lines of the file" rows={rows} rowKey={(r) => r.id} empty="No lines here." columns={[
          { key: "n", header: "Line", cell: (r) => <><span className="font-bold">{b!.sheets[r.sheet]?.name === "CSV" ? "Row" : b!.sheets[r.sheet]?.name} {r.row_no}</span><span className="block text-[11px] text-muted">{r.source_ref}</span></> },
          { key: "w", header: "What", cell: (r) => r.kind === "fees" ? <>{r.data.fee_name || "Fee"}<span className="block text-[11px] text-muted">{r.data.class_key} · {r.data.frequency}</span></> : <>{r.data.full_name || r.data.admission_no || "—"}<span className="block text-[11px] text-muted">{[r.kind === "balances" ? "Opening balance" : r.data.admission_no, r.data.class_key].filter(Boolean).join(" · ")}</span></> },
          { key: "a", header: "Amount", align: "right", cell: (r) => amount(r) ? pkr(amount(r)!) : <span className="text-muted">—</span> },
          { key: "s", header: "Result", cell: (r) => <><Badge tone={STATE[r.state].tone}>{STATE[r.state].label}</Badge>{[...r.problems, ...r.notes].map((p, i) => <span key={i} className={`mt-1 block max-w-[420px] text-[12px] ${i < r.problems.length && r.state !== "skipped" ? "text-coral-ink" : "text-muted"}`}>{p}</span>)}
            {r.student_id && admin && <Link href={`/admin/students/${r.student_id}`} className="mt-1 block text-[12px] font-bold text-brand">Open {r.admission_no}</Link>}{r.invoice_no && <Link href={`/invoices/${r.invoice_no}`} className="block text-[12px] font-bold text-brand">Opening balance invoice</Link>}</> },
          { key: "x", header: "Action", align: "right", cell: (r) => r.state === "failed" ? <form action={retryFailed.bind(null, b!.id)} className="flex justify-end gap-2"><input type="hidden" name="row" value={r.id} /><SubmitButton size="sm" name="action" value="retry" pendingText="Trying…">Try again</SubmitButton><SubmitButton size="sm" variant="secondary" name="action" value="leave" pendingText="Working…">Leave out</SubmitButton></form> : !open || !admin ? null : <Decide r={r} back={back} />},
        ]} /></div>
        <Pager page={page} pageSize={SIZE} total={total} params={{ step: "rows", state: typeof sp.state === "string" ? sp.state : undefined }} path={path} />
      </Card>
    );
  }

  function Decide({ r, back }: { r: ImportRow; back: string }) {
    const button = (action: string, label: string, primary = false) => <SubmitButton key={action} size="sm" variant={primary ? undefined : "secondary"} name="action" value={action} pendingText="Checking…">{label}</SubmitButton>;
    const taken = r.notes[0]?.endsWith("is already in SchoolPay.");
    return <form action={decideRow.bind(null, b!.id, r.id, back)} className="flex flex-wrap justify-end gap-2">
      {r.decision ? button("undo", "Undo") : r.state === "decide" ? [button("match", "Same student", true), !taken && button("create", "Add as new"), button("skip", "Leave out")] : r.state !== "skipped" && button("skip", "Leave out")}
    </form>;
  }

  async function Cutover() {
    const [allowed, collect] = await Promise.all([mayApprove(user), can(user, "fees.collect")]), blocked = t.fix + t.decide > 0;
    return (
      <Card className="p-6">
        <CardHeader title="Confirm the cutover" subtitle="From this date on, fees are billed and collected in SchoolPay" />
        {blocked && <div className="mt-4"><Notice tone="amber">{t.fix} line{t.fix === 1 ? "" : "s"} need a correction and {t.decide} need a decision first. <Link href={`${path}?step=rows`} className="font-bold underline">Open the lines</Link></Notice></div>}
        <dl className="mt-4 grid max-w-[560px] grid-cols-[1fr_auto] gap-y-2 text-[13px]">
          <dt>Total of all opening balances in the file</dt><dd className="text-right font-bold">{pkr(t.file_total)}</dd>
          {t.already > 0 && <><dt className="text-muted">Already imported before</dt><dd className="text-right text-muted">− {pkr(t.already)}</dd></>}
          {t.skipped_total > 0 && <><dt className="text-coral-ink">On lines that are left out</dt><dd className="text-right text-coral-ink">− {pkr(t.skipped_total)}</dd></>}
          <dt className="border-t border-line pt-2 font-bold">Will be imported, for {t.arrears} student{t.arrears === 1 ? "" : "s"}</dt><dd className="border-t border-line pt-2 text-right font-bold">{pkr(t.to_import)}</dd>
          <dt className="text-muted">New students</dt><dd className="text-right text-muted">{t.new_students}</dd>
        </dl>
        {!allowed || !collect ? <div className="mt-5"><Notice tone="blue">An accountant has to compare these figures with the school’s books and approve the cutover. They find this import under Move from Excel in their menu.</Notice></div> : (
          <form action={approveImport.bind(null, b!.id)} className="mt-6 grid max-w-[640px] gap-4 sm:grid-cols-2">
            <div><Label htmlFor="cutover_on">Cutover date</Label><Input id="cutover_on" name="cutover_on" type="date" max={today} defaultValue={b!.cutover_on ?? today} required /></div>
            <div><Label htmlFor="source_total">Total receivable in the school’s own books</Label><Input id="source_total" name="source_total" inputMode="decimal" placeholder="Copy it from your ledger, not from this page" required /></div>
            <div className="sm:col-span-2"><Label htmlFor="note">Note{t.skipped_total > 0 ? " (required: why balances are left out)" : ""}</Label><Input id="note" name="note" maxLength={500} required={t.skipped_total > 0} minLength={t.skipped_total > 0 ? 10 : undefined} /></div>
            <label className="flex items-start gap-2 text-[13px] font-bold text-ink sm:col-span-2"><input type="checkbox" name="checked" required className="mt-1" /> I compared this total with the school’s own books on the cutover date.</label>
            <p className="text-[12px] text-muted sm:col-span-2">Opening balances become invoices marked “Opening balance”. They are due on the cutover date, families can pay them like other fees, and no late fee is added to them. They are never counted as fees billed in SchoolPay.</p>
            <div><SubmitButton disabled={blocked} pendingText="Checking the figures…">Approve the cutover</SubmitButton></div>
          </form>
        )}
      </Card>
    );
  }

  async function Result() {
    const run = await can(user, "fees.collect"), left = Number(b!.approved_total) - Number(t.to_import);
    return (
      <Card className="p-6">
        <CardHeader title={b!.status === "done" ? "Import finished" : b!.status === "approved" ? "Ready to import" : "Import in progress"} subtitle={`Cutover ${date(b!.cutover_on!)}. Approved by ${b!.approver ?? "a former user"}, ${dateTime(b!.approved_at!)}`} />
        <dl className="my-4 grid max-w-[560px] grid-cols-[1fr_auto] gap-y-2 text-[13px]">
          <dt>The school’s own total</dt><dd className="text-right font-bold">{pkr(b!.source_total!)}</dd>
          <dt>Approved to import</dt><dd className="text-right font-bold">{pkr(b!.approved_total!)}</dd>
          {b!.status === "done" && <><dt>Imported opening balances</dt><dd className="text-right font-bold">{pkr(t.to_import)}</dd></>}
        </dl>
        {b!.approval_note && <p className="mb-4 text-[12px] text-muted">Note: {b!.approval_note}</p>}
        {b!.status === "done" ? <Notice tone={left ? "amber" : "mint"}>{left ? `${pkr(left)} was approved but is on lines that failed and were left out.` : "The imported balances agree with the approved total."}</Notice>
          : run ? <ImportRunner id={b!.id} total={t.imported + t.ready + t.failed} imported={t.imported} started={b!.status === "importing"} auto={sp.go === "1"} /> : <Notice tone="amber">You need the fee collection permission to run the import.</Notice>}
        {b!.status === "approved" && run && <form action={reopenReview.bind(null, b!.id)} className="mt-4"><SubmitButton size="sm" variant="secondary" pendingText="Working…">Withdraw the approval</SubmitButton></form>}
      </Card>
    );
  }
}
