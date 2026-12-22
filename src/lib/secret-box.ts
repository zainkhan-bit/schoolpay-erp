import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Encrypts merchant credentials before they reach the database. The key lives only in the server's PAYMENT_SECRETS_KEY.
 * To change it, move the old key to PAYMENT_SECRETS_KEY_OLD: old values stay readable and are sealed with the new key when saved.
 */
const keyFrom = (value: string | undefined) => (/^[0-9a-f]{64}$/i.test(value ?? "") ? Buffer.from(value!, "hex") : null);
export const secretsReady = () => keyFrom(process.env.PAYMENT_SECRETS_KEY) !== null;

/** `scope` ties the value to its owner, so a copied value can't be opened for another school or provider. */
export function sealSecrets(values: Record<string, string>, scope: string) {
  const key = keyFrom(process.env.PAYMENT_SECRETS_KEY);
  if (!key) throw new Error("PAYMENT_SECRETS_KEY is not set");
  const nonce = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(scope));
  const body = Buffer.concat([cipher.update(JSON.stringify(values), "utf8"), cipher.final()]);
  return `v1.${Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64")}`;
}

/** Null when no configured key opens it. */
export function openSecrets(sealed: string, scope: string): Record<string, string> | null {
  const raw = Buffer.from(sealed.replace(/^v1\./, ""), "base64");
  for (const key of [keyFrom(process.env.PAYMENT_SECRETS_KEY), keyFrom(process.env.PAYMENT_SECRETS_KEY_OLD)]) {
    if (!key || raw.length < 29) continue;
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
      decipher.setAAD(Buffer.from(scope));
      decipher.setAuthTag(raw.subarray(12, 28));
      return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8"));
    } catch { /* not this key */ }
  }
  return null;
}
