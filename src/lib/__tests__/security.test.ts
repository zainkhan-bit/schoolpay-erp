import { describe, expect, it } from "vitest";
import { sniffType, typeMatches } from "../file-type";
import { safePath } from "../safe-path";

describe("safePath", () => {
  it("keeps same-site paths", () => {
    expect(safePath("/admin/students?x=1", "/")).toBe("/admin/students?x=1");
  });
  it("refuses other sites and tricks", () => {
    for (const bad of ["//evil.com", "/\\evil.com", "https://evil.com", "evil.com", "", null, undefined, 42, "/ space", "javascript:alert(1)"]) {
      expect(safePath(bad, "/home")).toBe("/home");
    }
  });
});

describe("upload type check", () => {
  const bytes = (...b: number[]) => new Uint8Array([...b, ...Array(16).fill(0)]);
  it("recognises real files", () => {
    expect(sniffType(bytes(0x25, 0x50, 0x44, 0x46))).toBe("application/pdf");
    expect(sniffType(bytes(0x89, 0x50, 0x4e, 0x47))).toBe("image/png");
    expect(sniffType(bytes(0xff, 0xd8, 0xff))).toBe("image/jpeg");
    expect(sniffType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe("image/svg+xml");
  });
  it("refuses a file whose content does not match its label", () => {
    expect(typeMatches(new TextEncoder().encode("<html><script>alert(1)</script>"), "application/pdf")).toBe(false);
    expect(typeMatches(bytes(0x89, 0x50, 0x4e, 0x47), "image/jpeg")).toBe(false);
  });
});
