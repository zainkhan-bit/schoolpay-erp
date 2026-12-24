import "server-only";
import { Resolver } from "node:dns/promises";

/** Who runs a school's real mailboxes. SchoolPay never creates or reads them; it only sends alerts there. */
export const MAILBOX_PROVIDERS = { google: "Google Workspace", microsoft: "Microsoft 365", other: "Another provider" } as const;
export type MailboxProvider = keyof typeof MAILBOX_PROVIDERS;
export const domainRecord = (token: string) => `schoolpay-verification=${token}`;

/** Whether the domain's DNS has the school's record, which only somebody who runs the domain can add. */
export async function hasDomainRecord(domain: string, token: string): Promise<"yes" | "no" | "unreachable"> {
  const dns = new Resolver({ timeout: 4000, tries: 2 });
  // Tests bring their own name server. Everywhere else this is unset.
  if (process.env.DOMAIN_CHECK_DNS) dns.setServers([process.env.DOMAIN_CHECK_DNS]);
  try {
    return (await dns.resolveTxt(domain)).some((parts) => parts.join("").trim() === domainRecord(token)) ? "yes" : "no";
  } catch (e) {
    return ["ENODATA", "ENOTFOUND"].includes((e as { code?: string }).code ?? "") ? "no" : "unreachable";
  }
}
