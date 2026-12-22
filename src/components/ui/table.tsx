import type { ReactNode } from "react";

export type Column<T> = {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
  align?: "left" | "right" | "center";
};

/** Record table (Figma "Core / Record row"): 56px rows, line dividers. */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  empty = "Nothing to show yet.",
  caption,
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string | number;
  empty?: ReactNode;
  caption?: string;
}) {
  const align = (a?: string) => (a === "right" ? "text-right" : a === "center" ? "text-center" : "text-left");
  return (
    <div className="-mx-1 overflow-x-auto px-1" {...(caption ? { tabIndex: 0, role: "region", "aria-label": caption } : {})}>
      <table className="w-full min-w-[560px] border-collapse text-[12px]">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr className="border-b border-line">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={`px-3 py-3 text-[10px] font-bold text-muted uppercase ${align(c.align)} ${c.className ?? ""}`}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-3 py-10 text-center text-muted">
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={rowKey(r)} className="border-b border-line last:border-0 hover:bg-canvas/60">
                {columns.map((c) => (
                  <td key={c.key} className={`h-14 px-3 py-2 text-ink ${align(c.align)} ${c.className ?? ""}`}>
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
