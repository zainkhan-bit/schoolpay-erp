/** Read-only label/value tile (Figma component "Core / Field"). */
export function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex min-h-[62px] flex-col gap-[5px] rounded-12 border border-line bg-canvas px-[14px] py-[10px] font-bold break-words">
      <dt className="text-[10px] text-muted uppercase">{label}</dt>
      <dd className="text-[13px] text-ink">{value || "—"}</dd>
    </div>
  );
}

export function FieldGrid({ children }: { children: React.ReactNode }) {
  return <dl className="grid gap-4 sm:grid-cols-2 sm:gap-x-[18px]">{children}</dl>;
}
