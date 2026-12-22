import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as c from "./import-core";
import { parseCsv, readSpreadsheet, serialDate, SpreadsheetError, writeXlsx } from "./spreadsheet";

const today = "2026-12-22";
describe("reading files", () => {
  it.each(["openpyxl", "libreoffice"])("reads a workbook saved by %s: real dates, numbers as phones, formulas, empty rows, hidden sheets", (by) => {
    const sheets = readSpreadsheet(readFileSync(`test/fixtures/list-${by}.xlsx`));
    expect(sheets.map((s) => s.name)).toEqual(["Class list"]);
    const r = sheets[0].rows;
    expect(r[1]).toEqual(["G-1", "Sana Tariq", "F", "2015-04-12", "5A", "Tariq & Sons <PK>", "3005551234", "7500.5"]);
    // LibreOffice stores the result of a formula. openpyxl doesn’t, and that must not read as an empty balance.
    expect(r[2].slice(3)).toEqual(["13/02/2016", "Grade 5 - B", "Tariq Mehmood", "0300 5551234", by === "libreoffice" ? "1500" : "#NO RESULT"]);
    expect(r[3].every((x) => !x)).toBe(true);
    expect(r[4].slice(0, 5)).toEqual(["G-3", "علی خان", "M", "2014-12-31", "Six"]);
  });
  it("reads back what it writes, and text that looks like a formula stays text", () => {
    const [s] = readSpreadsheet(writeXlsx([{ name: "A/B: list", rows: [["Phone", "Note", "Amount"], ["0300123", '=HYPERLINK("x")', 12.5], ["<&>\"'", "ok", 3]] }]));
    expect(s).toEqual({ name: "A B  list", rows: [["Phone", "Note", "Amount"], ["0300123", '=HYPERLINK("x")', "12.5"], ["<&>\"'", "ok", "3"]] });
  });
  it("reads CSV with quotes, semicolons and Windows line ends", () => {
    expect(parseCsv('\ufeffa;b\r\n"x;1";"say ""hi""\nyou"\r\n')).toEqual([["a", "b"], ["x;1", 'say "hi"\nyou']]);
  });
  it("refuses what is not a spreadsheet, with a reason", () => {
    for (const bytes of [new Uint8Array(), new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]), new Uint8Array([0x50, 0x4b, 3, 4, 1, 2]), new TextEncoder().encode("only a header")]) expect(() => readSpreadsheet(bytes)).toThrow(SpreadsheetError);
  });
  it("counts days like Excel does, including the 1904 calendar", () => {
    expect([serialDate(1), serialDate(61), serialDate(42106), serialDate(40644, true)]).toEqual(["1900-01-01", "1900-03-01", "2015-04-12", "2015-04-12"]);
  });
});

describe("reading cells", () => {
  it("reads dates day first and refuses days that don't exist", () => {
    for (const [text, iso] of [["12/04/2015", "2015-04-12"], ["2015-04-12", "2015-04-12"], ["12-4-15", "2015-04-12"], ["12 Apr 2015", "2015-04-12"], ["April 12, 2015", "2015-04-12"], ["1st March 2016", "2016-03-01"], ["31/02/2016", null], ["04/13/2015", null], ["2015", null], ["soon", null]] as const) expect([text, c.readDate(text, today)]).toEqual([text, iso]);
  });
  it("reads amounts to the paisa and never guesses", () => {
    for (const [text, paisa] of [["Rs 7,500/-", 750000], ["1,25,000", 12500000], ["7500.55", 750055], ["(500)", -50000], ["-20", -2000], ["-", 0], ["", 0], ["nil", 0], ["7.500,00", null], ["12 000", null], ["paid", null], ["#NO RESULT", null]] as const) expect([text, c.readAmount(text)]).toEqual([text, paisa]);
  });
  it("sees one phone in all the ways it is written", () => {
    expect(new Set(["0300 5551234", "+92 300 5551234", "0092-300-5551234", "3005551234"].map((p) => c.phoneKey(c.readPhone(p)!)))).toEqual(new Set(["3005551234"]));
    expect(c.readPhone("55512")).toBeNull();
  });
  it("splits class names", () => {
    for (const [cls, sec, out] of [["5A", "", [5, "Grade 5", "A"]], ["Grade 6 - B", "", [6, "Grade 6", "B"]], ["Class Six", "a", [6, "Grade 6", "A"]], ["VIII", "Blue", [8, "Grade 8", "BLUE"]], ["Nursery B", "", [0, "Nursery", "B"]], ["O Level", "", [null, "O Level", ""]]] as const) expect([cls, Object.values(c.readClass(cls, sec))]).toEqual([cls, out]);
  });
});

describe("columns and rows", () => {
  it("recognises the headings schools use, each column once", () => {
    expect(c.guessColumns("students", ["GR No", "Student Name", "Sex", "DOB", "Class", "Father Name", "Mobile", "Dues"])).toEqual({ admission_no: "GR No", full_name: "Student Name", gender: "Sex", date_of_birth: "DOB", class: "Class", guardian_name: "Father Name", guardian_phone: "Mobile", opening_balance: "Dues" });
    expect(c.guessKind("Sheet1", ["Class", "Fee head", "Amount"])).toBe("fees");
    expect(c.guessKind("Sheet2", ["GR No", "Balance"])).toBe("balances");
    expect(c.guessKind("Instructions", ["Sheet", "Column"])).toBe("ignore");
  });
  const read = (v: Record<string, string>) => c.readStudent((k) => ({ full_name: "Sana Tariq", gender: "F", date_of_birth: "12/04/2015", class: "5A", guardian_name: "Tariq", guardian_phone: "03005551234", ...v })[k] ?? "", today);
  it("accepts a complete line and names each thing that is wrong", () => {
    expect(read({ opening_balance: "7,500" })).toMatchObject({ problems: [], data: { opening_balance: 7500, date_of_birth: "2015-04-12", guardian_phone: "03005551234", class_key: "5A" } });
    expect(read({ date_of_birth: "31/02/2015", gender: "x", guardian_phone: "12", opening_balance: "-5" }).problems).toHaveLength(4);
  });
  it("gives the same student the same key in every file", () => {
    expect(c.studentKey(read({ admission_no: "g-1" }).data)).toBe(c.studentKey(read({ admission_no: "G-1", full_name: "Other" }).data));
    expect(c.studentKey(read({ full_name: "sana  TARIQ", guardian_phone: "+923005551234" }).data)).toBe(c.studentKey(read({}).data));
  });
});
