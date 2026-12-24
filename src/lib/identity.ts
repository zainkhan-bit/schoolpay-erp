import "server-only";
import { randomBytes } from "node:crypto";
import type postgres from "postgres";
import { createToken, hashPassword } from "./auth";
import { sql } from "./db";
import { defaultDomain, parseLoginIdentifier } from "./identity-core";

type Tx = postgres.TransactionSql | postgres.Sql;

/** The school's institutional domain (its own once set, otherwise <slug>.schoolpay.pk). */
export async function schoolDomain(schoolId: number, tx: Tx = sql) {
  const [s] = await tx<{ email_domain: string | null; slug: string }[]>`select email_domain, slug from schools where id = ${schoolId}`;
  return s ? s.email_domain || defaultDomain(s.slug) : null;
}

/**
 * Give an account its institutional address (idempotent; SQL assign_institutional_email()).
 * Returns the address, or null for accounts outside a school.
 */
export async function ensureInstitutionalEmail(userId: number, tx: Tx = sql): Promise<string | null> {
  const [r] = await tx<{ address: string | null }[]>`select assign_institutional_email(${userId}) as address`;
  return r?.address ?? null;
}

/** Sign-in lookup: sign-in email, institutional email, proved personal email or SchoolPay student ID → user id. */
export async function resolveLogin(identifier: string): Promise<number | null> {
  const id = parseLoginIdentifier(identifier);
  if (id.kind === "invalid") return null;
  if (id.kind === "email") {
    const [r] = await sql<{ id: number }[]>`
      select id from users where lower(email) = ${id.value}
      union all
      select user_id from user_identities where value = ${id.value} and status = 'active' and user_id is not null
      union all
      select user_id from user_emails where address = ${id.value} and kind = 'personal' and verified_at is not null
      limit 1`;
    return r?.id ?? null;
  }
  // A student ID signs in to the account of the learner's current (or most recent) enrollment.
  const [r] = await sql<{ id: number | null }[]>`select login_by_student_id(${id.value}) as id`;
  return r?.id ?? null;
}

/** One-time activation link (14 days). Re-issuing cancels the previous link. */
export async function issueActivation(userId: number) {
  return createToken(userId, "activate", 14 * 24 * 60);
}

/** An unusable password: nobody can sign in until the account is activated with its own password. */
export const unusablePassword = () => hashPassword(randomBytes(32).toString("hex"));
