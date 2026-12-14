import { toMinorUnits } from "./wallet-protocol";

export type StatementLine = { reference: string; amount: string };

export function parseBankStatement(input: string): StatementLine[] {
  if (Buffer.byteLength(input) > 128_000) throw new Error("size");
  const rows = input.replace(/^\uFEFF/, "").trim().split(/\r?\n/).filter(row => row.trim());
  if (rows.length < 2 || rows.length > 1001) throw new Error("rows");
  function fields(row: string) {
    const match = /^\s*(?:"((?:[^"]|"")*)"|([^",]*))\s*,\s*(?:"((?:[^"]|"")*)"|([^",]*))\s*$/.exec(row);
    if (!match) throw new Error("columns");
    return [(match[1] ?? match[2]).replaceAll('""', '"').trim(), (match[3] ?? match[4]).replaceAll('""', '"').trim()];
  }
  if (fields(rows[0]).join(",").toLowerCase() !== "reference,amount") throw new Error("header");
  const seen = new Set<string>();
  return rows.slice(1).map(row => {
    const [reference, value] = fields(row);
    const minor = toMinorUnits(value);
    if (!reference || reference.length > 100 || !minor || minor > 999999999999) throw new Error("row");
    const amount = (minor / 100).toFixed(2);
    const key = JSON.stringify([reference, amount]);
    if (seen.has(key)) throw new Error("duplicate");
    seen.add(key);
    return { reference, amount };
  });
}
