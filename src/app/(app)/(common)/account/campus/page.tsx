import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { switchCampus } from "@/lib/actions/account";
import { requireSchoolUser } from "@/lib/auth";
import { allowedCampuses, currentCampusId } from "@/lib/queries/context";
import { roleConfig } from "@/lib/roles";

export const metadata: Metadata = { title: "Choose a campus · School Pay" };

export default async function CampusPage({ searchParams }: PageProps<"/account/campus">) {
  const user = await requireSchoolUser();
  const sp = await searchParams;
  const [campuses, current] = await Promise.all([allowedCampuses(user.id, user.schoolId), currentCampusId(user.schoolId)]);
  return (
    <>
      <PageHeader title="Choose a campus" subtitle="Switch only between campuses authorized for your account. Campus filters and the header update." />
      {sp.saved && <div className="mb-4"><Notice>Campus switched.</Notice></div>}
      {sp.error && <div className="mb-4"><Notice tone="coral">You can’t switch to that campus.</Notice></div>}
      <Card className="max-w-[640px] p-6">
        <CardHeader title="Authorized campuses" subtitle={`${campuses.length} available to you`} />
        <form action={switchCampus} className="mt-4 space-y-3">
          {campuses.map((c) => (
            <label key={c.id} className="flex cursor-pointer items-start justify-between gap-3 rounded-12 border border-line p-4 has-[:checked]:border-brand has-[:checked]:bg-mint/40">
              <span className="flex items-start gap-3">
                <input type="radio" name="campus" value={c.id} defaultChecked={c.id === current} className="mt-1" />
                <span><span className="block text-[14px] font-bold text-ink">{c.name}</span><span className="text-[12px] text-muted">{c.address || "No address on file"}</span></span>
              </span>
              {c.id === current ? <Badge>Current workspace</Badge> : <Badge tone="gray">Authorized</Badge>}
            </label>
          ))}
          <div className="flex gap-3 pt-2"><SubmitButton disabled={campuses.length < 2}>Switch campus</SubmitButton><ButtonLink href={roleConfig[user.role].home} variant="secondary">Cancel</ButtonLink></div>
        </form>
      </Card>
    </>
  );
}
