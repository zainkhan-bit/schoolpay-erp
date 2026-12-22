import { expect, it } from "vitest";
import { parseBankStatement } from "../bank-statement";

it("normalizes BOM, quoted references and exact minor units", () => {
  expect(parseBankStatement('\uFEFFreference,amount\r\n"TXN,1","10.2"\r\n')).toEqual([{ reference: "TXN,1", amount: "10.20" }]);
});

it.each(["reference,amount\nA,1.002", "reference,amount\nA,-1", "reference,amount\nA,1\nA,1.00", "date,amount\nA,10", "reference,amount\nA,1,2", "reference,amount,tax\nA,1,2", "reference,amount,fee\nA,1,1", "reference,amount,fee,settled_on\nA,10,1,2026-02-30"])("rejects invalid entries: %s", (csv) => {
  expect(() => parseBankStatement(csv)).toThrow();
});

it("reads the fee and settlement date of a provider's report", () => {
  expect(parseBankStatement('Reference,Amount,Fee,Settled_On\nA,100,"2.5",2026-12-24\nB,50,,\nC,20,0,')).toEqual([
    { reference: "A", amount: "100.00", fee: "2.50", settledOn: "2026-12-24" }, { reference: "B", amount: "50.00" }, { reference: "C", amount: "20.00", fee: "0.00" }]);
});
