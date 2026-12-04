/** Read-only label/value tile (Figma component "Core / Field"). */
export function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-h-[62px] flex-col gap-[5px] rounded-12 border border-line bg-canvas px-[14px] py-[10px] font-bold break-words">
      <dt className="text-[10px] uppercase text-muted">{label}</dt>
      <dd className="text-[13px] text-ink">{value}</dd>
    </div>
  );
}
