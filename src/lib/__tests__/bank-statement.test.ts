import { expect, it } from "vitest";
import { parseBankStatement } from "../bank-statement";

it("normalizes BOM, quoted references and exact minor units", () => {
  expect(parseBankStatement('\uFEFFreference,amount\r\n"TXN,1","10.2"\r\n')).toEqual([{ reference: "TXN,1", amount: "10.20" }]);
});

it.each(["reference,amount\nA,1.002", "reference,amount\nA,-1", "reference,amount\nA,1\nA,1.00", "date,amount\nA,10", "reference,amount\nA,1,2"])("rejects invalid entries: %s", (csv) => {
  expect(() => parseBankStatement(csv)).toThrow();
});
