import { UPLOAD_STATES, type UploadStatus } from "@/lib/upload-rules";
import { Badge } from "../ui/badge";

/** An uploaded document: a link once the scan found it clean, otherwise its name and where the scan stands. */
export function UploadLink({ href, name, status, removed = false }: { href: string; name: string; status: UploadStatus | null; removed?: boolean }) {
  const s = status ?? "pending";
  if (s === "clean" && !removed) return <a className="font-bold break-all text-brand hover:underline" href={href} download>{name}</a>;
  return <span className="break-all text-ink">{name} <Badge tone={removed ? "gray" : UPLOAD_STATES[s].tone}>{removed ? "Removed" : UPLOAD_STATES[s].label}</Badge></span>;
}
