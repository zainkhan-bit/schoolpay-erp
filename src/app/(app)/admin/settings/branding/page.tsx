/* eslint-disable @next/next/no-img-element -- logos are stored data URLs, not optimisable remote images */
import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { saveBranding, type Branding } from "@/lib/actions/school";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { SettingsTabs } from "../tabs";

export const metadata: Metadata = { title: "School branding · School Pay" };
const ERR: Record<string, string> = { display_name: "Enter the display name (3–120 characters).", primary_color: "Pick a colour.", logo: "Logo must be PNG, JPG, SVG or WebP under 300 KB.", letterhead: "Letterhead must be an image under 800 KB." };

export default async function BrandingPage({ searchParams }: PageProps<"/admin/settings/branding">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const [school] = await sql<{ name: string; city: string; address: string; phone: string; primary_color: string | null }[]>`select name, city, address, phone, primary_color from schools where id = ${user.schoolId}`;
  const [row] = await sql<{ value: Branding }[]>`select value from school_settings where school_id = ${user.schoolId} and key = 'branding'`;
  const b = row?.value ?? {};
  const color = b.primaryColor ?? school.primary_color ?? "#0f5c4d";
  const name = b.displayName ?? school.name;
  return (
    <>
      <PageHeader title="School branding" subtitle="Configure school identity and document branding" />
      <SettingsTabs current="branding" />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Please check the form."}</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>Branding saved. Certificates, letters and receipts use it from now on.</Notice></div>}
      <form action={saveBranding}>
        <BuilderLayout
          summary={[["Display name", name], ["Logo", b.logo ? "Uploaded" : "Not set"], ["Letterhead", b.letterhead ? "Uploaded" : "Default"]]}
          steps={[{ label: "Display name", done: Boolean(b.displayName) }, { label: "Logo", done: Boolean(b.logo) }, { label: "Primary colour", done: Boolean(b.primaryColor) }, { label: "Letterhead", done: Boolean(b.letterhead) }]}
          actions={<><SubmitButton>Save branding</SubmitButton><ButtonLink href="/admin/documents/templates" variant="secondary">Preview documents</ButtonLink></>}
          preview={
            <Card className="p-6">
              <CardHeader title="Document preview" subtitle="How the header of certificates, letters and receipts will look" />
              <div className="mt-4 overflow-hidden rounded-12 border border-line">
                <div className="flex items-center gap-4 px-6 py-5 text-paper" style={{ background: color }}>
                  {b.logo ? <img src={b.logo} alt="" className="size-14 rounded-full bg-paper object-contain p-1" /> : <span className="flex size-14 items-center justify-center rounded-full bg-paper text-[18px] font-bold" style={{ color }}>{name.slice(0, 2).toUpperCase()}</span>}
                  <span><span className="block text-[20px] font-bold">{name}</span><span className="text-[12px] opacity-80">{school.address || school.city} · {school.phone}</span></span>
                </div>
                {b.letterhead && <img src={b.letterhead} alt="Letterhead" className="max-h-[160px] w-full object-cover" />}
                <div className="space-y-2 bg-paper px-6 py-5"><div className="h-3 w-2/3 rounded bg-canvas" /><div className="h-3 w-1/2 rounded bg-canvas" /><div className="h-3 w-3/4 rounded bg-canvas" /></div>
              </div>
            </Card>
          }
        >
          <Card className="p-6">
            <CardHeader title="Identity" subtitle="Shown on the parent portal and on every official document" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="School display name" name="display_name"><Input id="display_name" name="display_name" required defaultValue={name} /></FormField>
              <FormField label="Primary colour" name="primary_color"><Input id="primary_color" name="primary_color" type="color" defaultValue={color} className="p-1" /></FormField>
              <FormField label="Logo" name="logo" hint="(PNG, JPG, SVG or WebP, under 300 KB)"><Input id="logo" name="logo" type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" className="py-2" /></FormField>
              <FormField label="Letterhead" name="letterhead" hint="(image under 800 KB)"><Input id="letterhead" name="letterhead" type="file" accept="image/png,image/jpeg,image/webp" className="py-2" /></FormField>
              {b.logo && <label className="flex items-center gap-2 text-[12px] text-ink"><input type="checkbox" name="remove_logo" /> Remove the current logo</label>}
            </div>
          </Card>
        </BuilderLayout>
      </form>
    </>
  );
}
