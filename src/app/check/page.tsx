import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PublicShell } from "@/components/shell/public-shell";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/form";

export const metadata: Metadata = { title: "Verify a certificate · School Pay" };

async function lookup(form: FormData) {
  "use server";
  const code = String(form.get("code") ?? "").trim().replace(/[^a-z0-9]/gi, "");
  redirect(code ? `/check/${code}` : "/check");
}

export default function VerifyPage() {
  return (
    <PublicShell>
      <section className="mx-auto max-w-[560px] px-6 py-16">
        <h1 className="text-[32px] font-bold text-ink">Verify a certificate</h1>
        <p className="mt-2 text-[14px] text-muted">Enter the verification code printed at the bottom of a certificate, letter or ID card issued through School Pay.</p>
        <form action={lookup} className="mt-8 rounded-16 border border-line bg-paper p-6 shadow-card">
          <Label htmlFor="code">Verification code</Label>
          <Input id="code" name="code" placeholder="e.g. 3F9A21C0DE" required autoComplete="off" />
          <Button className="mt-4 w-full">Verify</Button>
        </form>
      </section>
    </PublicShell>
  );
}
