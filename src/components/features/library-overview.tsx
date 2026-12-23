import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { ActionList, RecordList, RecordRow } from "@/components/ui/list";
import { Ring } from "@/components/ui/ring";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { remindBorrower } from "@/lib/actions/library";
import { num, pct, pkr } from "@/lib/format";
import { getLibraryStats, listLoans } from "@/lib/queries/library";
import { getSetting } from "@/lib/settings";

const link = "text-[11px] font-bold text-brand hover:underline";

/** Figma 23 (School Admin · Library) and the librarian dashboard. */
export async function LibraryOverview({ schoolId, base, reminded }: { schoolId: number; base: string; reminded?: string }) {
  const [rules, k, overdue, due] = await Promise.all([getSetting(schoolId, "library"), getLibraryStats(schoolId), listLoans(schoolId, { state: "overdue", limit: 12 }), listLoans(schoolId, { state: "due", limit: 6 })]);
  const avail = pct(k.available, k.copies);
  return (
    <>
      {reminded && <div className="mb-4"><Notice tone={reminded === "0" ? "amber" : "mint"}>{reminded === "0" ? "This borrower has no School Pay login. Contact them by phone." : `Reminder sent to ${reminded} account(s).`}</Notice></div>}
      <StatGrid>
        <StatCard label="Book titles" value={num(k.titles)} note={`${num(k.copies)} total copies`} />
        <StatCard label="Issued" value={num(k.issued)} note="Students and staff" tone="blue" />
        <StatCard label="Overdue" value={num(k.overdue)} note={`${pkr(k.fines_due)} fines`} tone="coral" />
        <StatCard label="Available" value={num(k.available)} note={`${avail} inventory`} tone="amber" />
      </StatGrid>
      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="p-5">
          <CardHeader title="Overdue items" subtitle="Borrowers requiring librarian follow-up" action={<Link className={link} href="/library/issue">Issue & return →</Link>} />
          <RecordList head={["Borrower", "Book", "Status", "Action"]} empty="No overdue books.">
            {[...overdue, ...due].map((l) => (
              <RecordRow
                key={l.id}
                item={<>{l.member}<span className="block text-[10px] font-normal text-muted">{l.member_ref}</span></>}
                detail={`${l.title} · ${l.days_late ? `${l.days_late} days late · ${pkr(l.days_late * rules.finePerDay)}` : `due ${l.due_on === new Date().toISOString().slice(0, 10) ? "today" : l.due_on}`}`}
                status={l.days_late ? <Badge tone="coral">Overdue</Badge> : <Badge tone="amber">Due</Badge>}
                action={<form action={remindBorrower.bind(null, l.id)}><input type="hidden" name="back" value={base} /><button className={link}>{l.days_late ? "Contact →" : "Remind →"}</button></form>}
              />
            ))}
          </RecordList>
        </Card>
        <div className="space-y-6">
          <Card className="p-5">
            <CardHeader title="Library health" subtitle="Inventory and lending" />
            <div className="mt-4 flex items-center gap-4">
              <Ring value={k.copies ? (k.available / k.copies) * 100 : 0} size={100}><span className="text-[16px] font-bold">{avail}</span></Ring>
              <ul className="space-y-1 text-[12px] text-muted"><li>{k.overdue} overdue books</li><li>{k.low} titles low on stock</li><li>{k.returned_today} returned today</li></ul>
            </div>
          </Card>
          <Card className="p-5">
            <CardHeader title="Library actions" />
            <ActionList items={[
              { label: "Add catalog item", href: "/library/catalog/new" },
              { label: "Issue a book", href: "/library/issue" },
              { label: "Process return", href: "/library/issue#loans" },
              { label: "Review fines", href: "/library/issue?state=overdue#loans" },
              { label: "Inventory report (CSV)", href: "/library/catalog/export" },
            ]} />
          </Card>
        </div>
      </div>
    </>
  );
}
