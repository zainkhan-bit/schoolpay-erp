import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, generateBackupCodes, hotp, maskEmail, normalizeBackupCode, otpauthUrl, totpCode, verifyTotp } from "../totp";

// RFC 6238 test secret "12345678901234567890" (SHA-1).
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));

describe("totp", () => {
  it("round-trips base32", () => {
    const b = Buffer.from("hello school pay");
    expect(base32Decode(base32Encode(b))).toEqual(b);
  });
  it("matches the RFC 6238 and RFC 4226 vectors", () => {
    expect(hotp(Buffer.from("12345678901234567890"), 0)).toBe("755224");
    expect(hotp(Buffer.from("12345678901234567890"), 1)).toBe("287082");
    expect(totpCode(RFC_SECRET, 59_000)).toBe("287082");
    expect(hotp(Buffer.from("12345678901234567890"), 37037036, 8)).toBe("07081804");
  });
  it("accepts one step of clock drift and refuses replays", () => {
    const now = 1_700_000_000_000;
    const code = totpCode(RFC_SECRET, now - 30_000);
    const step = verifyTotp(RFC_SECRET, code, 0, now);
    expect(step).not.toBeNull();
    expect(verifyTotp(RFC_SECRET, code, step!, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now - 120_000), 0, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, "12345", 0, now)).toBeNull();
  });
  it("builds an authenticator link", () => {
    expect(otpauthUrl("ABC", "a@b.pk")).toBe("otpauth://totp/School%20Pay%3Aa%40b.pk?secret=ABC&issuer=School%20Pay&algorithm=SHA1&digits=6&period=30");
  });
  it("makes distinct readable backup codes", () => {
    const codes = generateBackupCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    expect(codes[0]).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
    expect(normalizeBackupCode(" K7WQ-3M9X ")).toBe("k7wq3m9x");
  });
  it("masks emails", () => {
    expect(maskEmail("zainkhan@gmail.com")).toBe("z*****n@gmail.com");
    expect(maskEmail("ab@x.pk")).toBe("a*@x.pk");
  });
});
