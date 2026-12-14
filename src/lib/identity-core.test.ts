import { describe, expect, it } from "vitest";
import { formatIdentity, institutionalEmail, isStudentUid, luhnDigit, normalizeDomain, parseLoginIdentifier, validAdmissionFormat } from "./identity-core";

const uid = (body: string) => body + luhnDigit(body);

describe("student IDs", () => {
  it("uses a Luhn check digit (known vectors)", () => {
    expect(luhnDigit("7992739871")).toBe(3);
    expect(isStudentUid("79927398713")).toBe(true);
  });
  it("accepts generated IDs and rejects typos", () => {
    const id = uid("2600017");
    expect(id).toHaveLength(8);
    expect(isStudentUid(id)).toBe(true);
    // any single-digit change is caught
    for (let i = 0; i < id.length; i++) {
      const wrong = id.slice(0, i) + String((Number(id[i]) + 1) % 10) + id.slice(i + 1);
      expect(isStudentUid(wrong)).toBe(false);
    }
    // adjacent swap is caught too
    expect(isStudentUid(id[1] + id[0] + id.slice(2))).toBe(id[0] === id[1]);
  });
  it("rejects wrong lengths and non-digits", () => {
    expect(isStudentUid("1234567")).toBe(false);
    expect(isStudentUid("1234567890123")).toBe(false);
    expect(isStudentUid("2600017a")).toBe(false);
  });
});

describe("sign-in identifiers", () => {
  it("recognises emails, institutional emails and student IDs", () => {
    expect(parseLoginIdentifier(" Admin@Cedar.edu.pk ")).toEqual({ kind: "email", value: "admin@cedar.edu.pk" });
    expect(parseLoginIdentifier("26000173@students.cedar.edu.pk")).toEqual({ kind: "email", value: "26000173@students.cedar.edu.pk" });
    const id = uid("2600017");
    expect(parseLoginIdentifier(id)).toEqual({ kind: "student_id", value: id });
    expect(parseLoginIdentifier(`${id.slice(0, 4)}-${id.slice(4)}`)).toEqual({ kind: "student_id", value: id });
  });
  it("refuses anything else before touching the database", () => {
    expect(parseLoginIdentifier("12345678").kind).toBe(isStudentUid("12345678") ? "student_id" : "invalid");
    expect(parseLoginIdentifier("robert'); drop table users;--").kind).toBe("invalid");
    expect(parseLoginIdentifier("not-an-email@").kind).toBe("invalid");
    expect(parseLoginIdentifier("").kind).toBe("invalid");
  });
});

describe("institutional addresses", () => {
  it("builds addresses per audience", () => {
    const id = uid("2401198");
    expect(institutionalEmail("student", "cedar.edu.pk", { uid: id })).toBe(`${id}@students.cedar.edu.pk`);
    expect(institutionalEmail("teacher", "cedar.edu.pk", { serial: 125 })).toBe("tch00125@staff.cedar.edu.pk");
    expect(institutionalEmail("parent", "cedar.edu.pk", { serial: 125 })).toBe("parent00125@parents.cedar.edu.pk");
    expect(() => institutionalEmail("student", "cedar.edu.pk", { uid: "12345678" + "9" })).toThrow();
  });
  it("normalises and validates domains", () => {
    expect(normalizeDomain("https://Cedar.edu.pk/")).toBe("cedar.edu.pk");
    expect(normalizeDomain("@school.org")).toBe("school.org");
    expect(normalizeDomain("not a domain")).toBeNull();
    expect(normalizeDomain("localhost")).toBeNull();
  });
});

describe("admission number formats", () => {
  it("renders tokens like the database does", () => {
    const on = new Date("2026-04-02T00:00:00Z");
    expect(formatIdentity("ADM-{SEQ}", 1249, on)).toBe("ADM-1249");
    expect(formatIdentity("{YYYY}/{SEQ:5}", 42, on)).toBe("2026/00042");
    expect(formatIdentity("CS{YY}-{SEQ:3}", 7, on)).toBe("CS26-007");
    expect(formatIdentity("STU", 9, on)).toBe("STU9");
  });
  it("accepts only safe formats with exactly one sequence", () => {
    expect(validAdmissionFormat("ADM-{SEQ}")).toBe(true);
    expect(validAdmissionFormat("{YYYY}/{SEQ:5}")).toBe(true);
    expect(validAdmissionFormat("ADM")).toBe(false);
    expect(validAdmissionFormat("{SEQ}{SEQ}")).toBe(false);
    expect(validAdmissionFormat("A{X}{SEQ}")).toBe(false);
    expect(validAdmissionFormat("<script>{SEQ}")).toBe(false);
  });
});
