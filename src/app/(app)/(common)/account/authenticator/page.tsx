import type { Metadata } from "next";
import QRCode from "qrcode";
import { PageHeader } from "@/components/shell/page-header";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { otpauthUrl } from "@/lib/totp";
import { ConfirmAuthenticatorForm } from "../security-forms";
import { startAuthenticatorSetup } from "../security-actions";

export const metadata: Metadata = { title: "Authenticator app · School Pay" };

export default async function AuthenticatorPage() {
  const user = await requireUser();
  const [u] = await sql<{ pending: string | null; on: boolean }[]>`select totp_pending_secret as pending, totp_enabled_at is not null as on from users where id = ${user.id}`;
  const qr = u.pending ? await QRCode.toDataURL(otpauthUrl(u.pending, user.email), { margin: 1, width: 220, color: { dark: "#103b3a", light: "#ffffff" } }) : null;
  return (
    <>
      <PageHeader title="Authenticator app" subtitle="Get sign-in codes from Google Authenticator, Microsoft Authenticator or any similar app" />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="p-6">
          <CardHeader title={u.on && !u.pending ? "Authenticator app is on" : "Set up in three steps"} subtitle="Works without internet or SMS, and codes change every 30 seconds" />
          {!u.pending ? (
            <div className="mt-4 flex flex-col gap-4 text-[13px] text-muted">
              <p>{u.on ? "Your account already uses an authenticator app. Setting it up again replaces the old one, for example on a new phone." : "Install Google Authenticator or Microsoft Authenticator on your phone, then continue."}</p>
              <form action={startAuthenticatorSetup}><Button>{u.on ? "Move to a new phone" : "Start setup"}</Button></form>
              <ButtonLink href="/account#security" variant="ghost">Back to my account</ButtonLink>
            </div>
          ) : (
            <ol className="mt-4 flex flex-col gap-5 text-[13px] text-ink">
              <li>
                <p className="font-bold">1. Scan this QR code with the app</p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qr!} alt="QR code to add School Pay to your authenticator app" width={220} height={220} className="mt-3 rounded-12 border border-line" />
              </li>
              <li>
                <p className="font-bold">2. Or type this key by hand</p>
                <p className="mt-2 break-all rounded-12 bg-canvas p-3 font-mono text-[14px]" data-testid="totp-key">{u.pending.match(/.{1,4}/g)!.join(" ")}</p>
              </li>
              <li>
                <p className="mb-3 font-bold">3. Enter the code the app shows</p>
                <ConfirmAuthenticatorForm />
              </li>
            </ol>
          )}
        </Card>
        <Card className="p-6">
          <CardHeader title="Why use an app?" subtitle="Stronger than email codes" />
          <ul className="mt-4 flex list-disc flex-col gap-2 pl-5 text-[13px] text-muted">
            <li>Someone who knows your password still cannot sign in without your phone.</li>
            <li>Codes work offline and arrive instantly, with no email delays.</li>
            <li>You also get 10 backup codes in case you lose your phone.</li>
            <li>You can still ask for an email code when signing in.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
