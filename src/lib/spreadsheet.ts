import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

/**
 * Reads .xlsx and .csv files into plain text tables, and writes the templates and error reports. Only cell values are read:
 * formulas are never run (Excel stores their last result), and macros, links and drawings are ignored.
 */
export type Sheet = { name: string; rows: string[][] };
export class SpreadsheetError extends Error {}

export const MAX_FILE = 4 * 1024 * 1024, MAX_ROWS = 5000;
const MAX_UNPACKED = 80 * 1024 * 1024, MAX_COLUMNS = 60, MAX_CELL = 500;

export function readSpreadsheet(bytes: Uint8Array): Sheet[] {
  if (!bytes.length) throw new SpreadsheetError("The file is empty.");
  if (bytes.length > MAX_FILE) throw new SpreadsheetError("The file is larger than 4 MB. Remove pictures and unused sheets, then try again.");
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!zip && bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new SpreadsheetError("This is an old .xls file or it has a password. In Excel choose Save As, Excel Workbook (.xlsx), without a password.");
  const sheets = (zip ? readXlsx(bytes) : [{ name: "CSV", rows: parseCsv(decode(bytes)) }]).map((s) => ({ ...s, rows: tidy(s.rows) })).filter((s) => s.rows.length > 1);
  if (!sheets.length) throw new SpreadsheetError("No sheet with a header row and at least one row below it was found.");
  for (const s of sheets) {
    if (s.rows.length - 1 > MAX_ROWS) throw new SpreadsheetError(`The sheet ${s.name} has more than ${MAX_ROWS.toLocaleString("en")} rows. Split the file, for example by campus.`);
    if (s.rows[0].length > MAX_COLUMNS) throw new SpreadsheetError(`The sheet ${s.name} has more than ${MAX_COLUMNS} columns.`);
  }
  return sheets;
}

/** Trims cells and drops empty columns at the end. Empty rows stay, so row numbers match what Excel shows. */
function tidy(rows: string[][]) {
  const out = rows.map((r) => r.map((c) => c.replace(/[\u0000-\u0008\u000b-\u001f\u200b\ufeff]/g, "").replace(/\s+/g, " ").trim().slice(0, MAX_CELL)));
  while (out.length && !out.at(-1)!.some(Boolean)) out.pop();
  const width = Math.max(0, ...out.map((r) => r.findLastIndex(Boolean) + 1));
  return out.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ""));
}

function decode(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}

export function parseCsv(text: string): string[][] {
  const first = text.replace(/^\ufeff/, ""), line = first.slice(0, first.search(/[\r\n]|$/));
  const comma = [",", ";", "\t"].map((c) => [c, line.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const end = () => { row.push(cell); cell = ""; };
  for (let i = 0; i < first.length; i++) {
    const c = first[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (first[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === comma) end();
    else if (c === "\n" || c === "\r") { if (c === "\r" && first[i + 1] === "\n") i++; end(); rows.push(row); row = []; }
    else cell += c;
  }
  if (cell || row.length) { end(); rows.push(row); }
  return rows;
}

// ── xlsx ────────────────────────────────────────────────────────────
const unescape = (s: string) => s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(lt|gt|amp|quot|apos));/gi, (_, hex, dec, name) =>
  name ? { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }[name.toLowerCase() as "lt"]! : codePoint(hex ? parseInt(hex, 16) : Number(dec)));
const codePoint = (n: number) => (n <= 0x10ffff ? String.fromCodePoint(n) : "");
const attr = (tag: string, name: string) => { const m = tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)); return m ? unescape(m[1] ?? m[2]) : undefined; };
/** The text of <t> parts, without the pronunciation help Japanese files carry in <rPh>. */
const texts = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescape(m[1])).join("");

function readXlsx(bytes: Uint8Array): Sheet[] {
  let files: Record<string, Uint8Array>, size = 0;
  try {
    files = unzipSync(bytes, { filter: (f) => {
      if (!/^xl\/(workbook|sharedStrings|styles)\.xml$|^xl\/_rels\/workbook\.xml\.rels$|^xl\/worksheets\/[^/]+\.xml$/i.test(f.name)) return false;
      if ((size += f.originalSize) > MAX_UNPACKED) throw new SpreadsheetError("The file holds too much data. Keep only the student list, fees and balances.");
      return true;
    } });
  } catch (e) { throw e instanceof SpreadsheetError ? e : new SpreadsheetError("The file could not be opened. Save it again in Excel as .xlsx, or as CSV."); }
  // Some programs write every element with a prefix, for example <x:row>.
  const xml = (path: string) => { const f = files[path] ?? files[Object.keys(files).find((k) => k.toLowerCase() === path.toLowerCase()) ?? ""]; return f ? strFromU8(f).replace(/<(\/?)[a-z0-9]+:([a-z])/gi, "<$1$2") : ""; };
  const book = xml("xl/workbook.xml"), rels = xml("xl/_rels/workbook.xml.rels");
  if (!book) throw new SpreadsheetError("This is not an Excel workbook. Upload an .xlsx or .csv file.");
  const target = new Map([...rels.matchAll(/<Relationship\b([^>]*)>/g)].map((m) => [attr(m[1], "Id"), attr(m[1], "Target") ?? ""]));
  const shared = [...xml("xl/sharedStrings.xml").matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => texts(m[1] ?? ""));
  const styles = xml("xl/styles.xml");
  const formats = new Map([...styles.matchAll(/<numFmt\b([^>]*)>/g)].map((m) => [Number(attr(m[1], "numFmtId")), attr(m[1], "formatCode") ?? ""]));
  const dateStyle = [...(styles.match(/<cellXfs\b[\s\S]*?<\/cellXfs>/)?.[0] ?? "").matchAll(/<xf\b([^>]*)>/g)].map((m) => {
    const id = Number(attr(m[1], "numFmtId") ?? 0), code = (formats.get(id) ?? "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
    return (id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58) || /[dy]/i.test(code);
  });
  const from1904 = /<workbookPr\b[^>]*date1904\s*=\s*"(1|true)"/i.test(book);
  return [...book.matchAll(/<sheet\b([^>]*)>/g)].filter((m) => (attr(m[1], "state") ?? "visible") === "visible").map((m) => {
    const path = target.get(attr(m[1], "r:id") ?? attr(m[1], "\\w+:id")) ?? "";
    const rows: string[][] = [];
    let at = 0;
    for (const r of xml(path.startsWith("/") ? path.slice(1) : `xl/${path}`).matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const no = Number(attr(r[1], "r") ?? at + 1);
      if (no > MAX_ROWS * 3) break;
      while (rows.length < no - 1) rows.push([]);
      at = no;
      const cells: string[] = [];
      let col = -1;
      for (const c of (r[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attr(c[1], "r")?.match(/^[A-Z]+/)?.[0];
        col = ref ? [...ref].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0) - 1 : col + 1;
        if (col > 200) break;
        const type = attr(c[1], "t") ?? "n", body = c[2] ?? "", v = unescape(body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/)?.[1] ?? "");
        // A formula saved without its result must not pass for an empty cell: an opening balance would silently become 0.
        cells[col] = /<f\b/.test(body) && v === "" && type !== "str" ? "#NO RESULT" : type === "s" ? shared[Number(v)] ?? "" : type === "inlineStr" ? texts(body) : type === "b" ? (v === "1" ? "TRUE" : "FALSE")
          : type === "str" || type === "e" || v === "" ? v : type === "d" ? v.slice(0, 10) : dateStyle[Number(attr(c[1], "s") ?? 0)] ? serialDate(Number(v), from1904) : plainNumber(v);
      }
      rows[no - 1] = Array.from(cells, (x) => x ?? "");
    }
    return { name: attr(m[1], "name") ?? "Sheet", rows };
  });
}

/** Excel counts days from 1900 and believes that 1900 was a leap year. */
export function serialDate(n: number, from1904 = false) {
  if (!Number.isFinite(n) || n < 1 || n > 2958465) return String(n);
  const day = Math.floor(n) + (from1904 ? 1462 : 0);
  return new Date(Date.UTC(1899, 11, day < 60 ? 31 : 30) + day * 864e5).toISOString().slice(0, 10);
}
/** 3001234567 and 12500.5 as people write them, never 3.0012E9 or 0.30000000000000004. */
function plainNumber(v: string) {
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return Number.isInteger(n) ? n.toFixed(0) : String(Number(n.toPrecision(15)));
}

// ── Writing ─────────────────────────────────────────────────────────
const escape = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const column = (i: number): string => (i < 26 ? "" : column(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

export type OutCell = string | number | null | undefined;
/** A workbook with a bold first row on each sheet. Text stays text, so nothing in it can run as a formula. */
export function writeXlsx(sheets: { name: string; rows: OutCell[][]; widths?: number[] }[]): Uint8Array<ArrayBuffer> {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", pkg = "http://schemas.openxmlformats.org/package/2006";
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(`${head}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`),
    "_rels/.rels": strToU8(`${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`${head}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${sheets.map((s, i) => `<sheet name="${escape(s.name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`${head}<Relationships xmlns="${pkg}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`),
    // Style 1: bold heading. Style 2: text, so 0300… and 2015-04-12 stay as typed. Style 3: money.
    "xl/styles.xml": strToU8(`${head}<styleSheet xmlns="${main}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" xfId="0"/><xf numFmtId="0" fontId="1" xfId="0" applyFont="1"/><xf numFmtId="49" fontId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`),
  };
  sheets.forEach((s, i) => {
    const cols = Math.max(1, ...s.rows.map((r) => r.length));
    const rows = s.rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => v === null || v === undefined || v === "" ? "" : typeof v === "number" ? `<c r="${column(x)}${y + 1}" s="3"><v>${v}</v></c>` : `<c r="${column(x)}${y + 1}" s="${y === 0 ? 1 : 2}" t="inlineStr"><is><t xml:space="preserve">${escape(v)}</t></is></c>`).join("")}</row>`).join("");
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(`${head}<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${Array.from({ length: cols }, (_, x) => `<col min="${x + 1}" max="${x + 1}" width="${s.widths?.[x] ?? 18}" customWidth="1"/>`).join("")}</cols><sheetData>${rows}</sheetData></worksheet>`);
  });
  return zipSync(files, { level: 6 }) as Uint8Array<ArrayBuffer>;
}
export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
