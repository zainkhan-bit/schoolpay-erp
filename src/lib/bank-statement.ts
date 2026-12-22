import { toMinorUnits } from "./gateways/money";

/** `fee` and `settledOn` come from a provider's settlement report; a plain bank statement leaves them out. */
export type StatementLine = { reference: string; amount: string; fee?: string; settledOn?: string };

const COLUMNS = ["reference", "amount", "fee", "settled_on"];

function fields(row: string) {
  const out: string[] = [];
  const cell = /\s*(?:"((?:[^"]|"")*)"|([^",]*))\s*(,|$)/y;
  for (;;) {
    const match = cell.exec(row);
    if (!match) throw new Error("columns");
    out.push((match[1] ?? match[2]).replaceAll('""', '"').trim());
    if (match[3] === "") return out;
  }
}

export function parseBankStatement(input: string): StatementLine[] {
  if (Buffer.byteLength(input) > 128_000) throw new Error("size");
  const rows = input.replace(/^\uFEFF/, "").trim().split(/\r?\n/).filter(row => row.trim());
  if (rows.length < 2 || rows.length > 1001) throw new Error("rows");
  const head = fields(rows[0].toLowerCase());
  if (head[0] !== "reference" || head[1] !== "amount" || new Set(head).size !== head.length || head.some(name => !COLUMNS.includes(name))) throw new Error("header");
  const seen = new Set<string>();
  return rows.slice(1).map(row => {
    const cells = fields(row);
    if (cells.length !== head.length) throw new Error("columns");
    const [reference, value] = cells, fee = cells[head.indexOf("fee")], settledOn = cells[head.indexOf("settled_on")];
    const minor = toMinorUnits(value);
    if (!reference || reference.length > 100 || !minor || minor > 999999999999) throw new Error("row");
    const feeMinor = !fee ? null : /^0+(\.0{1,2})?$/.test(fee) ? 0 : toMinorUnits(fee);
    if (fee && (feeMinor === null || feeMinor >= minor)) throw new Error("row");
    if (settledOn && (!/^20\d{2}-\d{2}-\d{2}$/.test(settledOn) || new Date(`${settledOn}T00:00:00Z`).toJSON()?.slice(0, 10) !== settledOn)) throw new Error("row");
    const amount = (minor / 100).toFixed(2);
    const key = JSON.stringify([reference, amount]);
    if (seen.has(key)) throw new Error("duplicate");
    seen.add(key);
    return { reference, amount, ...(feeMinor === null ? {} : { fee: (feeMinor / 100).toFixed(2) }), ...(settledOn ? { settledOn } : {}) };
  });
}
